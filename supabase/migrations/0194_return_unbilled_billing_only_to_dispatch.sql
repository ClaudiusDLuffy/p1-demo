-- Correct an accidental Straight to Billing choice on an untouched order.
-- No customer rows are repaired by this migration. Dispatch remains a separate
-- normal assignment command; no invoice, visit or notification is created here.
begin;

alter table public.work_order_lifecycle_operations
  drop constraint work_order_lifecycle_operations_command_kind_check;
alter table public.work_order_lifecycle_operations
  add constraint work_order_lifecycle_operations_command_kind_check
  check (command_kind in ('eta','start','resume','pause','complete','capital_external_handoff',
    'capital_confirmed_completion','capital_quote_revision','capital_close_out',
    'reconcile_recorded_billing','billing_return_to_dispatch'));

create function public.billing_dispatch_return_blocker(w public.work_orders, p_returned boolean default false)
returns text language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if w.deleted_at is not null or w.closed_at is not null or w.is_capital
    or w.capital_status is not null or w.workflow_cycle<>0
    or (not p_returned and (not w.billing_only or w.status<>'pending_invoice'
      or w.functional_status::text is distinct from 'Completed'))
    or (p_returned and (w.billing_only or w.status<>'unassigned'
      or w.functional_status::text is distinct from 'New'
      or w.billing_ready_at is not null or w.billing_ready_by is not null)) then
    return 'BILLING_RETURN_NOT_ELIGIBLE';
  end if;
  if w.contractor_id is not null or w.assigned_technician_profile_id is not null
    or w.contractor_assignment_version<>0 or w.contractor_assignment_started_at is not null
    or w.assignment_transfer_pending_visit or w.dispatched_at is not null
    or w.start_time is not null or w.end_time is not null
    or exists(select 1 from public.work_order_visits where work_order_id=w.id)
    or exists(select 1 from public.work_order_assignment_history where work_order_id=w.id)
    or exists(select 1 from public.wo_parts where work_order_id=w.id) then
    return 'BILLING_RETURN_FIELD_HISTORY';
  end if;
  -- Include deleted documents and historical evidence. Never erase or undo a
  -- previous bill merely because its document is no longer in the current list.
  if exists(select 1 from public.invoices where work_order_id=w.id)
    or exists(select 1 from public.invoice_financial_operations where work_order_id=w.id)
    or exists(select 1 from public.work_order_external_billings where work_order_id=w.id)
    or exists(select 1 from public.work_order_billing_links
      where work_order_id=w.id or billing_work_order_id=w.id)
    or exists(select 1 from public.external_capital_quote_handoffs where work_order_id=w.id)
    or exists(select 1 from public.activities a where a.work_order_id=w.id and (
      a.event_key like 'invoice\_%' escape '\' or a.event_key like 'capital\_%' escape '\'
      or a.event_key in ('staff_billing','work_order_billed_externally',
        'work_order_billed_under_another','work_order_billing_coverage_added',
        'work_order_billing_closeout_reconciled','job_completed','check_in','check_out','job_paused'))) then
    return 'BILLING_RETURN_FINANCIAL_HISTORY';
  end if;
  if exists(select 1 from public.activities a where a.work_order_id=w.id and a.deleted_at is null
    and ((a.requires_7eleven_sync and a.synced_to_7eleven_at is null)
      or (a.requires_contractor_attention and a.contractor_attention_acknowledged_at is null))) then
    return 'BILLING_RETURN_PENDING_UPDATES';
  end if;
  return null;
end; $$;

create function public.get_billing_dispatch_return_v1(p_work_order_id text)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare w public.work_orders%rowtype;
begin
  if coalesce(auth.role(),'')<>'authenticated' then
    raise exception 'BILLING_RETURN_FORBIDDEN' using errcode='42501'; end if;
  perform public.require_external_billing_actor();
  if p_work_order_id is null or length(btrim(p_work_order_id)) not between 1 and 128 then
    raise exception 'BILLING_RETURN_INVALID_INPUT' using errcode='22023'; end if;
  select * into w from public.work_orders where id=p_work_order_id and deleted_at is null;
  if not found then raise exception 'BILLING_RETURN_NOT_FOUND' using errcode='P0002'; end if;
  return jsonb_build_object('workOrderId',w.id,'assignmentVersion',w.contractor_assignment_version,
    'workflowCycle',w.workflow_cycle,'lifecycleVersion',w.lifecycle_version,
    'blocker',public.billing_dispatch_return_blocker(w));
end; $$;

create function public.return_billing_only_to_dispatch_v1(
  p_work_order_id text,p_expected_assignment_version integer,p_expected_workflow_cycle integer,
  p_expected_lifecycle_version bigint,p_operation_id uuid,p_confirmed boolean,p_note text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare a public.profiles%rowtype; w public.work_orders%rowtype;
  o public.work_order_lifecycle_operations%rowtype; payload jsonb; v_result jsonb;
  note text:=btrim(coalesce(p_note,'')); blocker text; activity uuid;
begin
  if coalesce(auth.role(),'')<>'authenticated' then
    raise exception 'BILLING_RETURN_FORBIDDEN' using errcode='42501'; end if;
  a:=public.require_external_billing_actor();
  if p_work_order_id is null or length(btrim(p_work_order_id)) not between 1 and 128
    or p_operation_id is null or p_expected_assignment_version is null or p_expected_assignment_version<0
    or p_expected_workflow_cycle is null or p_expected_workflow_cycle<0
    or p_expected_lifecycle_version is null or p_expected_lifecycle_version<0
    or p_confirmed is distinct from true or length(note)>350 or note ~ '[[:cntrl:]]' then
    raise exception 'BILLING_RETURN_INVALID_INPUT' using errcode='22023'; end if;
  payload:=jsonb_build_object('confirmed',true,'note',note);
  perform pg_advisory_xact_lock(hashtextextended('billing-return:'||p_operation_id::text,0));
  select * into w from public.work_orders where id=p_work_order_id and deleted_at is null for update;
  if not found then raise exception 'BILLING_RETURN_NOT_FOUND' using errcode='P0002'; end if;
  -- Hold current staff authority through commit, not merely a pre-lock check.
  select * into a from public.profiles p where p.id=auth.uid() and p.active
    and p.role in ('manager','dispatcher','back_office')
    and not public.profile_has_staff_permission(p.id,'invoice_controller') for share;
  if not found then raise exception 'BILLING_RETURN_FORBIDDEN' using errcode='42501'; end if;
  select * into o from public.work_order_lifecycle_operations where operation_id=p_operation_id for update;
  if found then
    if o.work_order_id is distinct from w.id or o.actor_id is distinct from a.id
      or o.command_kind<>'billing_return_to_dispatch' or o.payload is distinct from payload
      or o.assignment_version is distinct from p_expected_assignment_version
      or o.workflow_cycle is distinct from p_expected_workflow_cycle
      or o.expected_lifecycle_version is distinct from p_expected_lifecycle_version
      or o.result is null or o.parent_snapshot is distinct from public.lifecycle_parent_snapshot(w)
      or public.billing_dispatch_return_blocker(w,true) is not null
      or not exists(select 1 from public.activities x where x.id=(o.result->>'activityId')::uuid
        and x.work_order_id=w.id and x.author_id=a.id and x.deleted_at is null
        and x.lifecycle_operation_id=p_operation_id and x.lifecycle_version=w.lifecycle_version
        and x.event_key='billing_only_returned_to_dispatch') then
      raise exception 'BILLING_RETURN_STALE' using errcode='PT409'; end if;
    return o.result||jsonb_build_object('applied',false,'reason','already_applied');
  end if;
  if w.contractor_assignment_version<>p_expected_assignment_version
    or w.workflow_cycle<>p_expected_workflow_cycle or w.lifecycle_version<>p_expected_lifecycle_version then
    raise exception 'BILLING_RETURN_STALE' using errcode='PT409'; end if;
  blocker:=public.billing_dispatch_return_blocker(w);
  if blocker is not null then raise exception '%',blocker using errcode='23514'; end if;
  insert into public.work_order_lifecycle_operations(operation_id,work_order_id,actor_id,command_kind,
    assignment_version,workflow_cycle,expected_lifecycle_version,payload)
  values(p_operation_id,w.id,a.id,'billing_return_to_dispatch',p_expected_assignment_version,
    p_expected_workflow_cycle,p_expected_lifecycle_version,payload);
  insert into public.work_order_lifecycle_transition_guards(transaction_id,work_order_id,actor_id,
    command_kind,operation_id,parent_allowed,visit_allowed,event_key)
  values(txid_current(),w.id,a.id,'billing_return_to_dispatch',p_operation_id,true,false,'billing_only_returned_to_dispatch');
  insert into public.work_order_reopen_transition_guards(transaction_id,work_order_id,actor_id)
  values(txid_current(),w.id,a.id);
  update public.work_orders set status='unassigned',functional_status='New',billing_only=false,
    billing_ready_at=null,billing_ready_by=null,updated_at=clock_timestamp() where id=w.id returning * into w;
  insert into public.activities(work_order_id,author_id,author_name,text,type,is_staff_only,is_staff_override,
    requires_7eleven_sync,requires_contractor_attention,event_key,event_data,lifecycle_operation_id,lifecycle_version)
  values(w.id,a.id,a.name,'Corrected an accidental Straight to Billing selection. Returned the same work order to Unassigned for normal contractor dispatch. No contractor was dispatched and no invoice or billing record was changed.'
    ||case when note='' then '' else ' Additional details: '||note end,'system',true,true,false,false,
    'billing_only_returned_to_dispatch',payload||jsonb_build_object('operationId',p_operation_id,
      'previousStatus','pending_invoice','previousBillingOnly',true,'contractorDispatched',false,
      'invoiceCreated',false,'billingRecorded',false),p_operation_id,w.lifecycle_version) returning id into activity;
  v_result:=public.finish_work_order_lifecycle_command(w.id,p_operation_id,activity,null)
    ||jsonb_build_object('billingOnly',false,'contractorId',null,'contractorDispatched',false,
      'invoiceCreated',false,'billingRecorded',false);
  update public.work_order_lifecycle_operations set result=v_result where operation_id=p_operation_id;
  delete from public.work_order_reopen_transition_guards where transaction_id=txid_current()
    and work_order_id=w.id and actor_id=a.id;
  return v_result;
end; $$;

-- Do not let raw updates bypass this guarded recovery by clearing just the flag.
create function public.protect_billing_only_dispatch_return()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if old.billing_only and not new.billing_only and not public.lifecycle_is_owner_maintenance()
    and not exists(select 1 from public.work_order_lifecycle_transition_guards g
      where g.transaction_id=txid_current() and g.work_order_id=new.id and g.actor_id=auth.uid()
        and g.command_kind='billing_return_to_dispatch' and g.parent_allowed) then
    raise exception 'Use the guarded Return to dispatch action' using errcode='42501'; end if;
  return new;
end; $$;
create trigger protect_billing_only_dispatch_return before update of billing_only on public.work_orders
  for each row execute function public.protect_billing_only_dispatch_return();

create function public.protect_billing_dispatch_return_activity()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if tg_op<>'INSERT' then
    if old.event_key='billing_only_returned_to_dispatch' then
      raise exception 'Dispatch recovery evidence is immutable' using errcode='42501'; end if;
  end if;
  if tg_op<>'DELETE' and new.event_key='billing_only_returned_to_dispatch' and (
    tg_op<>'INSERT' or not new.is_staff_only or not new.is_staff_override
    or new.requires_7eleven_sync or new.requires_contractor_attention
    or new.lifecycle_operation_id is null or not exists(
      select 1 from public.work_order_lifecycle_transition_guards g
      where g.transaction_id=txid_current() and g.work_order_id=new.work_order_id
        and g.actor_id=auth.uid() and g.command_kind='billing_return_to_dispatch'
        and g.operation_id=new.lifecycle_operation_id and g.event_key=new.event_key)) then
    raise exception 'Dispatch recovery evidence requires its owning command' using errcode='42501'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end; $$;
create trigger protect_billing_dispatch_return_activity before insert or update or delete on public.activities
  for each row execute function public.protect_billing_dispatch_return_activity();

revoke all on function public.billing_dispatch_return_blocker(public.work_orders,boolean),
  public.protect_billing_only_dispatch_return(),public.protect_billing_dispatch_return_activity(),
  public.get_billing_dispatch_return_v1(text),
  public.return_billing_only_to_dispatch_v1(text,integer,integer,bigint,uuid,boolean,text)
  from public,anon,authenticated,service_role;
grant execute on function public.get_billing_dispatch_return_v1(text),
  public.return_billing_only_to_dispatch_v1(text,integer,integer,bigint,uuid,boolean,text) to authenticated;
notify pgrst,'reload schema';
commit;
