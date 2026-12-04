-- Operational staff can attest finished field work without technician action.
-- This never closes billing, changes invoices, invents visits or fills unknown
-- equipment/times. An existing open visit requires its exact actual checkout.
begin;

create function public.get_staff_field_completion_v1(p_work_order_id text)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare w public.work_orders%rowtype; v public.work_order_visits%rowtype;
begin
  perform public.require_external_billing_actor();
  if p_work_order_id is null or length(p_work_order_id) not between 1 and 128 then
    raise exception 'STAFF_COMPLETION_INVALID_INPUT' using errcode='22023'; end if;
  select * into w from public.work_orders where id=p_work_order_id and deleted_at is null;
  if not found then raise exception 'STAFF_COMPLETION_NOT_FOUND' using errcode='P0002'; end if;
  if (select count(*) from public.work_order_visits where work_order_id=w.id and check_out_at is null)>1 then
    raise exception 'STAFF_COMPLETION_VISIT_CONFLICT' using errcode='PT409'; end if;
  select * into v from public.work_order_visits where work_order_id=w.id and check_out_at is null;
  return jsonb_build_object('workOrderId',w.id,'assignmentVersion',w.contractor_assignment_version,
    'workflowCycle',w.workflow_cycle,'lifecycleVersion',w.lifecycle_version,'status',w.status,
    'functionalStatus',w.functional_status,'billingOnly',w.billing_only,'isCapital',w.is_capital,
    'transferPending',w.assignment_transfer_pending_visit,'storeTimezone',w.store_timezone,
    'storeState',w.store_state,'openVisit',case when v.id is null then null else
      jsonb_build_object('id',v.id,'checkInAt',v.check_in_at) end,
    'latestVisitAt',(select max(greatest(check_in_at,check_out_at)) from public.work_order_visits where work_order_id=w.id));
end; $$;

create function public.confirm_staff_field_completion_v1(
  p_work_order_id text,p_expected_assignment_version integer,p_expected_workflow_cycle integer,
  p_expected_lifecycle_version bigint,p_operation_id uuid,p_expected_visit_id uuid,
  p_completed_at timestamptz,p_confirmed boolean,p_note text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare a public.profiles%rowtype; w public.work_orders%rowtype; v public.work_order_visits%rowtype;
  replay jsonb; v_result jsonb; activity uuid; next_status public.wo_status;
  note text:=btrim(coalesce(p_note,'')); latest_visit_at timestamptz;
begin
  a:=public.require_external_billing_actor();
  if p_confirmed is distinct from true or length(note)>350 or note ~ '[[:cntrl:]]'
    or (p_completed_at is not null and not isfinite(p_completed_at)) then
    raise exception 'STAFF_COMPLETION_INVALID_INPUT' using errcode='22023'; end if;
  if p_completed_at>clock_timestamp()+interval '5 minutes' then
    raise exception 'STAFF_COMPLETION_FUTURE_TIME' using errcode='22023'; end if;
  replay:=public.begin_work_order_lifecycle_command(p_work_order_id,p_expected_assignment_version,
    p_expected_workflow_cycle,p_expected_lifecycle_version,p_operation_id,'complete',
    jsonb_build_object('staffConfirmed',true,'expectedVisitId',p_expected_visit_id,
      'actualCompletedAt',p_completed_at,'note',note));
  if replay is not null then return replay; end if;
  -- Authorization is repeated after acquiring the parent lock.
  a:=public.require_external_billing_actor();
  select * into strict w from public.work_orders where id=p_work_order_id;
  if w.billing_only or w.assignment_transfer_pending_visit
    or w.status::text not in ('unassigned','assigned','wip','parts','completed',
      'pending_invoice','pending_approval','pending_payment','capital','pending_capital_completion') then
    raise exception 'STAFF_COMPLETION_NOT_ELIGIBLE' using errcode='23514'; end if;
  if (select count(*) from public.work_order_visits where work_order_id=w.id and check_out_at is null)>1 then
    raise exception 'STAFF_COMPLETION_VISIT_CONFLICT' using errcode='PT409'; end if;
  select * into v from public.work_order_visits where work_order_id=w.id and check_out_at is null for update;
  if v.id is distinct from p_expected_visit_id or (v.id is not null and v.contractor_id is distinct from w.contractor_id) then
    raise exception 'STAFF_COMPLETION_VISIT_CHANGED' using errcode='PT409'; end if;
  if w.functional_status::text='Completed' and v.id is null then
    raise exception 'STAFF_COMPLETION_ALREADY_COMPLETE' using errcode='PT409'; end if;
  if v.id is not null and p_completed_at is null then
    raise exception 'STAFF_COMPLETION_CHECKOUT_REQUIRED' using errcode='22023'; end if;
  select max(greatest(check_in_at,check_out_at)) into latest_visit_at
    from public.work_order_visits where work_order_id=w.id;
  if p_completed_at is not null and (p_completed_at<latest_visit_at or p_completed_at<w.start_time) then
    raise exception 'STAFF_COMPLETION_TIME_ORDER' using errcode='22023'; end if;
  next_status:=case when w.status::text in ('pending_invoice','pending_approval','pending_payment',
    'capital','pending_capital_completion') then w.status else 'completed'::public.wo_status end;
  update public.work_orders set status=next_status,functional_status='Completed',
    end_time=coalesce(p_completed_at,end_time) where id=w.id;
  if v.id is not null then
    update public.work_order_visits set check_out_at=p_completed_at,checked_out_by=a.id where id=v.id;
  end if;
  activity:=public.insert_work_order_lifecycle_activity(w.id,p_operation_id,
    'P1 staff confirmed field work is complete without waiting for technician confirmation.'
      ||case when v.id is not null then ' Actual visit checkout: '||p_completed_at::text||'.'
        when p_completed_at is not null then ' Actual completion: '||p_completed_at::text||'.'
        else ' Actual completion time was not supplied; no time or visit was invented.' end
      ||' Billing and payment remain separate.'||case when note='' then '' else ' Note: '||note end,
    jsonb_build_object('staffConfirmed',true,'confirmedBy',a.id,'confirmedAt',clock_timestamp(),
      'actualCompletedAt',p_completed_at,'visitId',v.id,'note',note,'previousWorkOrderStatus',w.status,
      'preservedWorkOrderStatus',next_status,'invoiceCreated',false,'billingRecorded',false,'paymentRecorded',false));
  v_result:=public.finish_work_order_lifecycle_command(w.id,p_operation_id,activity,v.id)
    ||jsonb_build_object('staffConfirmed',true,'actualCompletedAt',p_completed_at,
      'invoiceCreated',false,'billingRecorded',false,'paymentRecorded',false);
  update public.work_order_lifecycle_operations set result=v_result where operation_id=p_operation_id;
  return v_result;
end; $$;

revoke all on function public.get_staff_field_completion_v1(text),
  public.confirm_staff_field_completion_v1(text,integer,integer,bigint,uuid,uuid,timestamptz,boolean,text)
  from public,anon,authenticated,service_role;
grant execute on function public.get_staff_field_completion_v1(text),
  public.confirm_staff_field_completion_v1(text,integer,integer,bigint,uuid,uuid,timestamptz,boolean,text) to authenticated;
comment on function public.confirm_staff_field_completion_v1(text,integer,integer,bigint,uuid,uuid,timestamptz,boolean,text) is
  'Staff-only, versioned and replay-safe attestation of finished field work. Exact actual checkout required for open visit. No billing/payment, assignment, asset or original invoice mutation.';
notify pgrst,'reload schema';
commit;
