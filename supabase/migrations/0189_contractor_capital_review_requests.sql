-- Contractor requests are portal-only alerts, not capital reclassification,
-- field completion, a quote, a customer submission, or work authorization.
begin;

create table public.work_order_capital_review_requests (
  id uuid primary key,
  work_order_id text not null references public.work_orders(id) on delete restrict,
  contractor_id uuid not null references public.profiles(id) on delete restrict,
  assignment_version integer not null check (assignment_version>=0),
  workflow_cycle integer not null check (workflow_cycle>=0),
  requested_lifecycle_version bigint not null check (requested_lifecycle_version>=0),
  requested_by uuid not null references public.profiles(id) on delete restrict,
  requester_name text not null,
  reason text not null check (length(btrim(reason)) between 5 and 1000),
  created_at timestamptz not null default clock_timestamp(),
  state text not null default 'pending' check (state in ('pending','approved','declined')),
  review_operation_id uuid unique,
  reviewed_by uuid references public.profiles(id) on delete restrict,
  reviewer_name text,
  review_note text,
  reviewed_at timestamptz,
  review_assignment_version integer,
  review_workflow_cycle integer,
  review_lifecycle_version bigint,
  result jsonb,
  constraint capital_review_decision_complete check (
    (state='pending' and review_operation_id is null and reviewed_by is null and reviewer_name is null
      and review_note is null and reviewed_at is null and review_assignment_version is null
      and review_workflow_cycle is null and review_lifecycle_version is null and result is null)
    or (state<>'pending' and review_operation_id is not null and reviewed_by is not null
      and reviewer_name is not null and review_note is not null and length(review_note)<=1000
      and (state<>'declined' or length(btrim(review_note))>=5) and reviewed_at is not null
      and review_assignment_version is not null and review_assignment_version>=0
      and review_workflow_cycle is not null and review_workflow_cycle>=0
      and review_lifecycle_version is not null and review_lifecycle_version>=0
      and result is not null)
  )
);
create unique index capital_review_one_pending_assignment
  on public.work_order_capital_review_requests(work_order_id,assignment_version,workflow_cycle) where state='pending';
create index capital_review_pending_inbox
  on public.work_order_capital_review_requests(created_at desc,id desc) where state='pending';
create index capital_review_work_order_history
  on public.work_order_capital_review_requests(work_order_id,created_at desc,id desc);
comment on table public.work_order_capital_review_requests is
  'Immutable request facts and one guarded P1 decision. Persistent portal-only alert; opening a job does not resolve it. No email/SMS/provider delivery.';

create table public.capital_review_transition_guards (
  transaction_id bigint not null,
  request_id uuid not null,
  actor_id uuid not null,
  action text not null check (action in ('request','review')),
  primary key(transaction_id,request_id)
);
alter table public.work_order_capital_review_requests enable row level security;
alter table public.capital_review_transition_guards enable row level security;
revoke all on public.work_order_capital_review_requests,public.capital_review_transition_guards
  from public,anon,authenticated,service_role;

create function public.protect_capital_review_request()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if tg_op='DELETE' then raise exception 'Capital review evidence is immutable' using errcode='42501'; end if;
  if not exists(select 1 from public.capital_review_transition_guards g where g.transaction_id=txid_current()
    and g.request_id=new.id and g.actor_id=auth.uid() and g.action=case when tg_op='INSERT' then 'request' else 'review' end) then
    raise exception 'Capital review evidence requires its owning command' using errcode='42501'; end if;
  if tg_op='INSERT' then
    if new.state<>'pending' or new.requested_by is distinct from auth.uid() then
      raise exception 'Invalid capital review origin' using errcode='42501'; end if;
  else
    if old.state<>'pending' or new.state not in ('approved','declined') or new.reviewed_by is distinct from auth.uid()
      or (to_jsonb(new)-array['state','review_operation_id','reviewed_by','reviewer_name','review_note','reviewed_at',
        'review_assignment_version','review_workflow_cycle','review_lifecycle_version','result'])
        is distinct from (to_jsonb(old)-array['state','review_operation_id','reviewed_by','reviewer_name','review_note','reviewed_at',
        'review_assignment_version','review_workflow_cycle','review_lifecycle_version','result']) then
      raise exception 'Capital review evidence is immutable' using errcode='42501'; end if;
  end if;
  return new;
end; $$;
create trigger protect_capital_review_request before insert or update or delete
  on public.work_order_capital_review_requests for each row execute function public.protect_capital_review_request();

create function public.capital_review_work_eligible(w public.work_orders)
returns boolean language sql immutable set search_path=public,pg_temp as $$
  select w.deleted_at is null and w.contractor_id is not null and not coalesce(w.billing_only,false)
    and not coalesce(w.is_capital,false)
    and w.status::text in ('assigned','wip','parts','completed','pending_invoice','pending_approval','pending_payment');
$$;
create function public.capital_review_request_json(r public.work_order_capital_review_requests,w public.work_orders)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('id',r.id,'workOrderId',r.work_order_id,'contractorId',r.contractor_id,
    'contractorName',(select coalesce(nullif(company,''),name) from public.profiles where id=r.contractor_id),
    'assignmentVersion',r.assignment_version,'workflowCycle',r.workflow_cycle,
    'requestedBy',r.requested_by,'requesterName',r.requester_name,'reason',r.reason,'createdAt',r.created_at,
    'state',r.state,'reviewedBy',r.reviewed_by,'reviewerName',r.reviewer_name,'reviewNote',r.review_note,'reviewedAt',r.reviewed_at,
    'stale',r.assignment_version<>w.contractor_assignment_version or r.workflow_cycle<>w.workflow_cycle
      or r.contractor_id is distinct from w.contractor_id,
    'canApprove',r.state='pending' and r.assignment_version=w.contractor_assignment_version
      and r.workflow_cycle=w.workflow_cycle and r.contractor_id=w.contractor_id and public.capital_review_work_eligible(w));
$$;

create function public.get_capital_review_context_v1(p_work_order_id text,p_request_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare a public.profiles%rowtype; w public.work_orders%rowtype; items jsonb; pending boolean; eligible boolean;
begin
  a:=public.require_work_order_lifecycle_actor(p_work_order_id);
  select * into w from public.work_orders where id=p_work_order_id and deleted_at is null;
  if not found then raise exception 'CAPITAL_REVIEW_NOT_FOUND' using errcode='P0002'; end if;
  if p_request_id is not null and not exists(select 1 from public.work_order_capital_review_requests r
    where r.id=p_request_id and r.work_order_id=w.id and (a.role<>'contractor' or
      (r.contractor_id=w.contractor_id and r.assignment_version=w.contractor_assignment_version and r.workflow_cycle=w.workflow_cycle))) then
    raise exception 'CAPITAL_REVIEW_NOT_FOUND' using errcode='P0002'; end if;
  select coalesce(jsonb_agg(public.capital_review_request_json(r,w) order by (r.state='pending') desc,r.created_at desc,r.id desc),'[]')
    into items from (select * from public.work_order_capital_review_requests r where r.work_order_id=w.id
      and (p_request_id is null or r.id=p_request_id) and (a.role<>'contractor' or
        (r.contractor_id=w.contractor_id and r.assignment_version=w.contractor_assignment_version and r.workflow_cycle=w.workflow_cycle))
      order by (r.state='pending') desc,r.created_at desc,r.id desc limit 10) r;
  select exists(select 1 from public.work_order_capital_review_requests r where r.work_order_id=w.id
    and r.assignment_version=w.contractor_assignment_version and r.workflow_cycle=w.workflow_cycle and r.state='pending') into pending;
  eligible:=a.role='contractor' and public.capital_review_work_eligible(w) and not pending;
  return jsonb_build_object('workOrderId',w.id,'actorId',a.id,'actorKind',case when a.role='contractor' then 'contractor' else 'staff' end,
    'assignmentVersion',w.contractor_assignment_version,'workflowCycle',w.workflow_cycle,'lifecycleVersion',w.lifecycle_version,
    'workOrderStatus',w.status,'canRequest',eligible,'requests',items,
    'blocker',case when pending then 'A capital review request is already awaiting P1 review.'
      when not public.capital_review_work_eligible(w) then 'This job is not eligible for a new capital review request.' else null end);
end; $$;

create function public.request_capital_review_v1(p_work_order_id text,p_expected_assignment_version integer,
  p_expected_workflow_cycle integer,p_expected_lifecycle_version bigint,p_request_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare a public.profiles%rowtype; w public.work_orders%rowtype; r public.work_order_capital_review_requests%rowtype;
  reason text:=btrim(coalesce(p_reason,''),E' \t\n\r'); applied boolean:=true;
begin
  a:=public.require_work_order_lifecycle_actor(p_work_order_id);
  if a.role<>'contractor' then raise exception 'CAPITAL_REVIEW_CONTRACTOR_REQUIRED' using errcode='42501'; end if;
  if p_request_id is null or length(reason) not between 5 and 1000 or reason ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]'
    or p_expected_assignment_version is null or p_expected_workflow_cycle is null or p_expected_lifecycle_version is null
    or p_expected_assignment_version<0 or p_expected_workflow_cycle<0 or p_expected_lifecycle_version<0 then
    raise exception 'CAPITAL_REVIEW_INVALID_INPUT' using errcode='22023'; end if;
  select * into w from public.work_orders where id=p_work_order_id and deleted_at is null for update;
  if not found then raise exception 'CAPITAL_REVIEW_NOT_FOUND' using errcode='P0002'; end if;
  a:=public.require_work_order_lifecycle_actor(p_work_order_id);
  if w.contractor_assignment_version<>p_expected_assignment_version or w.workflow_cycle<>p_expected_workflow_cycle then
    raise exception 'CAPITAL_REVIEW_STALE' using errcode='PT409'; end if;
  select * into r from public.work_order_capital_review_requests where id=p_request_id;
  if found then
    if r.work_order_id<>w.id or r.requested_by<>a.id or r.contractor_id<>w.contractor_id
      or r.assignment_version<>p_expected_assignment_version or r.workflow_cycle<>p_expected_workflow_cycle
      or r.requested_lifecycle_version<>p_expected_lifecycle_version or r.reason is distinct from reason then
      raise exception 'CAPITAL_REVIEW_OPERATION_REUSED' using errcode='PT409'; end if;
    applied:=false;
  else
    if w.lifecycle_version<>p_expected_lifecycle_version then raise exception 'CAPITAL_REVIEW_STALE' using errcode='PT409'; end if;
    if not public.capital_review_work_eligible(w) then raise exception 'CAPITAL_REVIEW_INELIGIBLE' using errcode='23514'; end if;
    if exists(select 1 from public.work_order_capital_review_requests x where x.work_order_id=w.id
      and x.assignment_version=w.contractor_assignment_version and x.workflow_cycle=w.workflow_cycle and x.state='pending') then
      raise exception 'CAPITAL_REVIEW_ALREADY_PENDING' using errcode='PT409'; end if;
    insert into public.capital_review_transition_guards values(txid_current(),p_request_id,a.id,'request');
    insert into public.work_order_capital_review_requests(id,work_order_id,contractor_id,assignment_version,workflow_cycle,
      requested_lifecycle_version,requested_by,requester_name,reason)
    values(p_request_id,w.id,w.contractor_id,w.contractor_assignment_version,w.workflow_cycle,w.lifecycle_version,
      a.id,left(coalesce(a.name,'Contractor'),200),reason) returning * into r;
    delete from public.capital_review_transition_guards where transaction_id=txid_current() and request_id=p_request_id;
  end if;
  return jsonb_build_object('action','request','operationId',p_request_id,'applied',applied,
    'workOrderId',w.id,'assignmentVersion',w.contractor_assignment_version,'workflowCycle',w.workflow_cycle,
    'lifecycleVersion',w.lifecycle_version,'workOrderStatus',w.status,'request',public.capital_review_request_json(r,w));
end; $$;

create function public.review_capital_request_v1(p_work_order_id text,p_expected_assignment_version integer,
  p_expected_workflow_cycle integer,p_expected_lifecycle_version bigint,p_request_id uuid,p_operation_id uuid,
  p_decision text,p_note text,p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare a public.profiles%rowtype; w public.work_orders%rowtype; r public.work_order_capital_review_requests%rowtype;
  note text:=btrim(coalesce(p_note,''),E' \t\n\r'); saved jsonb;
begin
  a:=public.require_external_billing_actor();
  if p_operation_id is null or p_request_id is null or p_confirmed is distinct from true
    or p_decision is null or p_decision not in ('approved','declined') or length(note)>1000
    or (p_decision='declined' and length(note)<5) or note ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]'
    or p_expected_assignment_version is null or p_expected_workflow_cycle is null or p_expected_lifecycle_version is null
    or p_expected_assignment_version<0 or p_expected_workflow_cycle<0 or p_expected_lifecycle_version<0 then
    raise exception 'CAPITAL_REVIEW_INVALID_INPUT' using errcode='22023'; end if;
  select * into w from public.work_orders where id=p_work_order_id and deleted_at is null for update;
  if not found then raise exception 'CAPITAL_REVIEW_NOT_FOUND' using errcode='P0002'; end if;
  a:=public.require_external_billing_actor();
  select * into r from public.work_order_capital_review_requests where id=p_request_id and work_order_id=w.id for update;
  if not found then raise exception 'CAPITAL_REVIEW_NOT_FOUND' using errcode='P0002'; end if;
  if r.state<>'pending' then
    if r.review_operation_id is distinct from p_operation_id or r.reviewed_by is distinct from a.id
      or r.state<>p_decision or r.review_note is distinct from note
      or r.review_assignment_version is distinct from p_expected_assignment_version
      or r.review_workflow_cycle is distinct from p_expected_workflow_cycle
      or r.review_lifecycle_version is distinct from p_expected_lifecycle_version then
      raise exception 'CAPITAL_REVIEW_ALREADY_REVIEWED' using errcode='PT409'; end if;
    if w.contractor_assignment_version<>(r.result->>'assignmentVersion')::integer
      or w.workflow_cycle<>(r.result->>'workflowCycle')::integer or w.lifecycle_version<>(r.result->>'lifecycleVersion')::bigint
      or w.status::text is distinct from r.result->>'workOrderStatus' then
      raise exception 'CAPITAL_REVIEW_STALE' using errcode='PT409'; end if;
    return r.result||jsonb_build_object('applied',false,'request',public.capital_review_request_json(r,w));
  end if;
  if w.contractor_assignment_version<>p_expected_assignment_version or w.workflow_cycle<>p_expected_workflow_cycle
    or w.lifecycle_version<>p_expected_lifecycle_version then raise exception 'CAPITAL_REVIEW_STALE' using errcode='PT409'; end if;
  if p_decision='approved' then
    if r.assignment_version<>w.contractor_assignment_version or r.workflow_cycle<>w.workflow_cycle
      or r.contractor_id is distinct from w.contractor_id then raise exception 'CAPITAL_REVIEW_STALE' using errcode='PT409'; end if;
    if not public.capital_review_work_eligible(w) then raise exception 'CAPITAL_REVIEW_INELIGIBLE' using errcode='23514'; end if;
    perform public.flag_work_order_capital_v1(w.id,w.contractor_assignment_version,w.workflow_cycle,w.lifecycle_version);
    select * into strict w from public.work_orders where id=p_work_order_id;
  end if;
  insert into public.capital_review_transition_guards values(txid_current(),p_request_id,a.id,'review');
  update public.work_order_capital_review_requests set state=p_decision,review_operation_id=p_operation_id,
    reviewed_by=a.id,reviewer_name=left(coalesce(a.name,'P1 staff'),200),review_note=note,reviewed_at=clock_timestamp(),
    review_assignment_version=p_expected_assignment_version,review_workflow_cycle=p_expected_workflow_cycle,
    review_lifecycle_version=p_expected_lifecycle_version,
    result=jsonb_build_object('action','review','operationId',p_operation_id,'applied',true,'workOrderId',w.id,
      'assignmentVersion',w.contractor_assignment_version,'workflowCycle',w.workflow_cycle,
      'lifecycleVersion',w.lifecycle_version,'workOrderStatus',w.status)
    where id=p_request_id returning * into r;
  saved:=r.result||jsonb_build_object('request',public.capital_review_request_json(r,w));
  -- The immutable decision stores its receipt core once. Project the same
  -- request facts on the first response and on an idempotent replay.
  delete from public.capital_review_transition_guards where transaction_id=txid_current() and request_id=p_request_id;
  return saved;
end; $$;

create function public.get_capital_review_alert_count_v1()
returns bigint language plpgsql stable security definer set search_path=public,pg_temp as $$
declare n bigint;
begin
  perform public.require_external_billing_actor();
  select count(*) into n from public.work_order_capital_review_requests r join public.work_orders w on w.id=r.work_order_id
    where r.state='pending' and w.deleted_at is null;
  return n;
end; $$;
create function public.list_capital_review_inbox_v1(p_cursor jsonb default null,p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare before_at timestamptz; before_id uuid; items jsonb; cursor jsonb; more boolean; n bigint;
begin
  perform public.require_external_billing_actor();
  if p_limit is null or p_limit not between 1 and 25 then raise exception 'CAPITAL_REVIEW_INVALID_INPUT' using errcode='22023'; end if;
  if p_cursor is not null then
    if jsonb_typeof(p_cursor) is distinct from 'object' or not (p_cursor ?& array['createdAt','id'])
      or exists(select 1 from jsonb_object_keys(p_cursor) k where k not in ('createdAt','id'))
      or jsonb_typeof(p_cursor->'createdAt') is distinct from 'string' or length(p_cursor->>'createdAt')>80
      or jsonb_typeof(p_cursor->'id') is distinct from 'string' then
      raise exception 'CAPITAL_REVIEW_INVALID_INPUT' using errcode='22023'; end if;
    begin before_at:=(p_cursor->>'createdAt')::timestamptz; before_id:=(p_cursor->>'id')::uuid;
    exception when others then raise exception 'CAPITAL_REVIEW_INVALID_INPUT' using errcode='22023'; end;
    if before_at is null or not isfinite(before_at) or before_id is null then
      raise exception 'CAPITAL_REVIEW_INVALID_INPUT' using errcode='22023'; end if;
  end if;
  with candidates as materialized (
    select r,w as parent from public.work_order_capital_review_requests r join public.work_orders w on w.id=r.work_order_id
    where r.state='pending' and w.deleted_at is null
      and (before_at is null or (r.created_at,r.id)<(before_at,before_id))
    order by r.created_at desc,r.id desc limit p_limit+1
  ), page as (select * from candidates order by (r).created_at desc,(r).id desc limit p_limit)
  select coalesce((select jsonb_agg(public.capital_review_request_json(r,parent)
      ||jsonb_build_object('storeNumber',(parent).store_number,'summary',left(coalesce((parent).summary,''),300))
      order by (r).created_at desc,(r).id desc) from page),'[]'::jsonb),
    (select count(*)>p_limit from candidates),
    (select jsonb_build_object('createdAt',(r).created_at,'id',(r).id) from page order by (r).created_at,(r).id limit 1)
    into items,more,cursor;
  n:=public.get_capital_review_alert_count_v1();
  return jsonb_build_object('items',items,'hasMore',more,'nextCursor',case when more then cursor else null end,'totalCount',n);
end; $$;

revoke all on function public.protect_capital_review_request(),public.capital_review_work_eligible(public.work_orders),
  public.capital_review_request_json(public.work_order_capital_review_requests,public.work_orders)
  from public,anon,authenticated,service_role;
revoke all on function public.get_capital_review_context_v1(text,uuid),
  public.request_capital_review_v1(text,integer,integer,bigint,uuid,text),
  public.review_capital_request_v1(text,integer,integer,bigint,uuid,uuid,text,text,boolean),
  public.get_capital_review_alert_count_v1(),public.list_capital_review_inbox_v1(jsonb,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.get_capital_review_context_v1(text,uuid),
  public.request_capital_review_v1(text,integer,integer,bigint,uuid,text),
  public.review_capital_request_v1(text,integer,integer,bigint,uuid,uuid,text,text,boolean),
  public.get_capital_review_alert_count_v1(),public.list_capital_review_inbox_v1(jsonb,integer) to authenticated;
notify pgrst,'reload schema';
commit;
