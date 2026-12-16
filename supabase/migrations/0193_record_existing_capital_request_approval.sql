-- Resolve an explicit pending P1 request decision when the same job is already
-- capital. Never re-flag the parent, replay authorization, or backfill history.
begin;

create function public.capital_review_existing_work_eligible(w public.work_orders)
returns boolean language sql immutable set search_path=public,pg_temp as $$
  select w.deleted_at is null and w.contractor_id is not null
    and coalesce(w.is_capital,false) and not coalesce(w.billing_only,false)
    and not coalesce(w.assignment_transfer_pending_visit,false)
    and w.status::text in ('capital','pending_capital_completion','assigned','wip','parts',
      'completed','pending_invoice','pending_approval','pending_payment');
$$;

-- Preserve canApprove's v1 meaning. Old clients must not accidentally issue a
-- flag-and-approve operation for an already-capital job. New clients opt into
-- the distinct decision-only command through this additional capability.
create or replace function public.capital_review_request_json(
  r public.work_order_capital_review_requests,w public.work_orders
)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('id',r.id,'workOrderId',r.work_order_id,'contractorId',r.contractor_id,
    'contractorName',(select coalesce(nullif(company,''),name) from public.profiles where id=r.contractor_id),
    'assignmentVersion',r.assignment_version,'workflowCycle',r.workflow_cycle,
    'requestedBy',r.requested_by,'requesterName',r.requester_name,'reason',r.reason,'createdAt',r.created_at,
    'state',r.state,'reviewedBy',r.reviewed_by,'reviewerName',r.reviewer_name,'reviewNote',r.review_note,'reviewedAt',r.reviewed_at,
    'stale',r.assignment_version<>w.contractor_assignment_version or r.workflow_cycle<>w.workflow_cycle
      or r.contractor_id is distinct from w.contractor_id,
    'canApprove',r.state='pending' and r.assignment_version=w.contractor_assignment_version
      and r.workflow_cycle=w.workflow_cycle and r.contractor_id=w.contractor_id and public.capital_review_work_eligible(w),
    'canRecordExistingCapital',r.state='pending' and r.assignment_version=w.contractor_assignment_version
      and r.workflow_cycle=w.workflow_cycle and r.contractor_id=w.contractor_id
      and public.capital_review_existing_work_eligible(w));
$$;

create function public.approve_existing_capital_request_v1(
  p_work_order_id text,p_expected_assignment_version integer,
  p_expected_workflow_cycle integer,p_expected_lifecycle_version bigint,
  p_request_id uuid,p_operation_id uuid,p_note text,p_confirmed boolean
)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  a public.profiles%rowtype; w public.work_orders%rowtype;
  r public.work_order_capital_review_requests%rowtype;
  note text:=btrim(coalesce(p_note,''),E' \t\n\r');
begin
  a:=public.require_external_billing_actor();
  if p_work_order_id is null or length(p_work_order_id) not between 1 and 128
    or p_request_id is null or p_operation_id is null or p_confirmed is distinct from true
    or p_expected_assignment_version is null or p_expected_workflow_cycle is null
    or p_expected_lifecycle_version is null or p_expected_assignment_version<0
    or p_expected_workflow_cycle<0 or p_expected_lifecycle_version<0
    or length(note)>1000 or note ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' then
    raise exception 'CAPITAL_REVIEW_INVALID_INPUT' using errcode='22023';
  end if;
  select * into w from public.work_orders
    where id=p_work_order_id and deleted_at is null for update;
  if not found then raise exception 'CAPITAL_REVIEW_NOT_FOUND' using errcode='P0002'; end if;
  a:=public.require_external_billing_actor();
  select * into r from public.work_order_capital_review_requests
    where id=p_request_id and work_order_id=w.id for update;
  if not found then raise exception 'CAPITAL_REVIEW_NOT_FOUND' using errcode='P0002'; end if;

  if r.state<>'pending' then
    if r.state<>'approved' or r.review_operation_id is distinct from p_operation_id
      or r.reviewed_by is distinct from a.id or r.review_note is distinct from note
      or r.review_assignment_version is distinct from p_expected_assignment_version
      or r.review_workflow_cycle is distinct from p_expected_workflow_cycle
      or r.review_lifecycle_version is distinct from p_expected_lifecycle_version
      or r.result->>'approvalMode' is distinct from 'existing_capital_preserved'
      or r.result->'workOrderChanged' is distinct from 'false'::jsonb then
      raise exception 'CAPITAL_REVIEW_ALREADY_REVIEWED' using errcode='PT409';
    end if;
    if w.contractor_assignment_version<>(r.result->>'assignmentVersion')::integer
      or w.workflow_cycle<>(r.result->>'workflowCycle')::integer
      or w.lifecycle_version<>(r.result->>'lifecycleVersion')::bigint
      or w.status::text is distinct from r.result->>'workOrderStatus' then
      raise exception 'CAPITAL_REVIEW_STALE' using errcode='PT409';
    end if;
    return r.result||jsonb_build_object('applied',false,'request',public.capital_review_request_json(r,w));
  end if;

  if w.contractor_assignment_version<>p_expected_assignment_version
    or w.workflow_cycle<>p_expected_workflow_cycle
    or w.lifecycle_version<>p_expected_lifecycle_version
    or r.assignment_version<>w.contractor_assignment_version
    or r.workflow_cycle<>w.workflow_cycle or r.contractor_id is distinct from w.contractor_id then
    raise exception 'CAPITAL_REVIEW_STALE' using errcode='PT409';
  end if;
  if not public.capital_review_existing_work_eligible(w) then
    raise exception 'CAPITAL_REVIEW_INELIGIBLE' using errcode='23514';
  end if;

  insert into public.capital_review_transition_guards values(txid_current(),p_request_id,a.id,'review');
  update public.work_order_capital_review_requests set state='approved',review_operation_id=p_operation_id,
    reviewed_by=a.id,reviewer_name=left(coalesce(a.name,'P1 staff'),200),review_note=note,
    reviewed_at=clock_timestamp(),review_assignment_version=p_expected_assignment_version,
    review_workflow_cycle=p_expected_workflow_cycle,review_lifecycle_version=p_expected_lifecycle_version,
    result=jsonb_build_object('action','review','operationId',p_operation_id,'applied',true,
      'workOrderId',w.id,'assignmentVersion',w.contractor_assignment_version,'workflowCycle',w.workflow_cycle,
      'lifecycleVersion',w.lifecycle_version,'workOrderStatus',w.status,
      'approvalMode','existing_capital_preserved','workOrderChanged',false)
    where id=p_request_id returning * into r;
  delete from public.capital_review_transition_guards
    where transaction_id=txid_current() and request_id=p_request_id;
  return r.result||jsonb_build_object('request',public.capital_review_request_json(r,w));
end;
$$;

revoke all on function public.capital_review_existing_work_eligible(public.work_orders),
  public.capital_review_request_json(public.work_order_capital_review_requests,public.work_orders)
  from public,anon,authenticated,service_role;
revoke all on function public.approve_existing_capital_request_v1(text,integer,integer,bigint,uuid,uuid,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.approve_existing_capital_request_v1(text,integer,integer,bigint,uuid,uuid,text,boolean)
  to authenticated;
comment on function public.approve_existing_capital_request_v1(text,integer,integer,bigint,uuid,uuid,text,boolean) is
  'Explicit operational staff approval of a current pending request on an existing open capital job. Records the decision now without modifying parent, quote, authorization, invoices, visits or old activities.';
notify pgrst,'reload schema';
commit;
