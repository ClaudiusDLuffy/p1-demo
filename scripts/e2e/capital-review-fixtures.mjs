import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {linkedBillingSql as sql} from './linked-billing-test-support.mjs';
export const quote=v=>`'${String(v).replaceAll("'","''")}'`;
export const actorSql=(statement,email='e2e.direct@p1.invalid',role='authenticated')=>`begin;
 select set_config('request.jwt.claims',jsonb_build_object('role',${quote(role)},'sub',
 (select id from public.profiles where email=${quote(email)}))::text,true) is not null;
 set local role ${role}; ${statement}; commit;`;
export const readActor=(statement,email,role)=>JSON.parse(sql(actorSql(`select ${statement}`,email,role)).split('\n').at(-1));
export function capitalFixture({owner='e2e.direct@p1.invalid',status='assigned',source='manual',billingOnly=false,capital=false}={}) {
 const work=`E2E-CR-${randomUUID().slice(0,8)}`;
 sql(`insert into public.work_orders(id,status,functional_status,store_number,store_state,store_timezone,summary,description,
 contractor_id,contractor_assignment_version,contractor_assignment_started_at,workflow_cycle,lifecycle_version,source,billing_only,is_capital)
 values(${quote(work)},${quote(status)},'Dispatched','E2E001','TX','America/Chicago','Synthetic capital request',
 'Synthetic fixture for contractor capital review',(select id from public.profiles where email=${quote(owner)}),1,now()-interval '1 hour',0,0,${quote(source)},${billingOnly},${capital});`);
 return {work};
}
export const capitalContext=(f,email='e2e.direct@p1.invalid',request)=>readActor(`public.get_capital_review_context_v1(${quote(f.work)},${request?quote(request)+'::uuid':'null'})`,email);
export function requestCall(f,{id=randomUUID(),reason='Synthetic failed compressor requires replacement.',context=capitalContext(f)}={}) {
 return {id,reason,context,call:`public.request_capital_review_v1(${quote(f.work)},${context.assignmentVersion},${context.workflowCycle},${context.lifecycleVersion},${quote(id)},${quote(reason)})`};
}
export function reviewCall(f,request,{id=randomUUID(),decision='approved',note='',confirmed=true,context=capitalContext(f,'e2e.manager@p1.invalid',request)}={}) {
 return {id,context,call:`public.review_capital_request_v1(${quote(f.work)},${context.assignmentVersion},${context.workflowCycle},${context.lifecycleVersion},${quote(request)},${quote(id)},${quote(decision)},${quote(note)},${confirmed})`};
}
export function capitalSnapshot(f) {
 return JSON.parse(sql(`select jsonb_build_object('parent',to_jsonb(w),
 'visits',(select coalesce(jsonb_agg(to_jsonb(v) order by id),'[]') from public.work_order_visits v where work_order_id=w.id),
 'invoices',(select coalesce(jsonb_agg(to_jsonb(i) order by id),'[]') from public.invoices i where work_order_id=w.id),
 'activities',(select coalesce(jsonb_agg(to_jsonb(a) order by id),'[]') from public.activities a where work_order_id=w.id),
 'requests',(select count(*) from public.work_order_capital_review_requests where work_order_id=w.id),
 'pending',(select count(*) from public.work_order_capital_review_requests where work_order_id=w.id and state='pending'))
 from public.work_orders w where id=${quote(f.work)}`));
}
export function assertOperationalUnchanged(before,after){
 for(const key of ['parent','visits','invoices','activities'])assert.deepEqual(after[key],before[key],`Changed ${key}`);
}
export function resolveDisposableCapitalAlerts() {
 assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
 assert.equal(sql("select count(*) from public.work_order_capital_review_requests where work_order_id not like 'E2E-CR-%'"),'0');
 // Resolve only this feature's disposable synthetic alerts through the real
 // staff command. Retain immutable request/decision history; do not delete it.
 const items=JSON.parse(sql(`select coalesce(jsonb_agg(row_to_json(item)),'[]') from (
  select r.id,w.id work_id,w.contractor_assignment_version av,w.workflow_cycle wc,w.lifecycle_version lv
  from public.work_order_capital_review_requests r join public.work_orders w on w.id=r.work_order_id
  where r.state='pending' and w.deleted_at is null and w.id like 'E2E-CR-%' order by w.id,r.id) item`));
 for(const item of items)readActor(`public.review_capital_request_v1(${quote(item.work_id)},${item.av},${item.wc},${item.lv},
  ${quote(item.id)},${quote(randomUUID())},'declined','Disposable synthetic fixture cleanup; no live records affected.',true)`,'e2e.manager@p1.invalid');
}
