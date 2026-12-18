import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {linkedBillingSql as sql} from './linked-billing-test-support.mjs';
import {billingDispatchFixtureSql,billingReturnQuote as q} from './billing-dispatch-return-fixtures.mjs';
assert.equal(process.env.P1_E2E_PROJECT_ID,'p1-demo-recursive-20261125-fi5oom');
assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
const source=readFileSync(new URL('../../supabase/migrations/0194_return_unbilled_billing_only_to_dispatch.sql',import.meta.url),'utf8');
const installed=sql("select to_regprocedure('public.get_billing_dispatch_return_v1(text)') is not null")==='t';
const migration=installed?'':source.replace(/^begin;\s*$/m,'').replace(/commit;\s*$/,'');
let passed=0;
const pass=label=>{passed++;console.log('PASS '+label);};
const auth=(email='e2e.manager@p1.invalid',role='authenticated')=>`select set_config('request.jwt.claims',jsonb_build_object('role',${q(role)},'sub',
 (select id from public.profiles where email=${q(email)}))::text,true) is not null;set local role ${role};`;
const call=(f,v={})=>{const a={assignment:'w.contractor_assignment_version',cycle:'w.workflow_cycle',lifecycle:'w.lifecycle_version',
 operation:q(randomUUID())+'::uuid',confirmed:'true',note:"''",...v};
 return `public.return_billing_only_to_dispatch_v1(${q(f.work)},${a.assignment},${a.cycle},${a.lifecycle},${a.operation},${a.confirmed},${a.note})`;};
const run=(f,body,{before='',after='',email,role}={})=>sql('begin;'+migration+f.statement+before+
 `create temporary table billing_return_before as select to_jsonb(w) as record from public.work_orders w where id=${q(f.work)};
 grant select on billing_return_before to authenticated;`+auth(email,role)+
 `do $probe$ declare w public.work_orders%rowtype;r jsonb;replay jsonb;c jsonb;code text;message text;begin
 select * into w from public.work_orders where id=${q(f.work)};`+body+'end;$probe$;reset role;'+after+'rollback;');

for(const email of ['e2e.manager@p1.invalid','e2e.dispatcher@p1.invalid','e2e.backoffice@p1.invalid']){
 const f=billingDispatchFixtureSql(),op=q(randomUUID())+'::uuid',command=call(f,{operation:op});
 run(f,`c:=public.get_billing_dispatch_return_v1(w.id);if c->>'blocker' is not null then raise exception 'Unexpected blocker %',c->>'blocker';end if;
 r:=${command};replay:=${command};
 if r->>'workOrderStatus'<>'unassigned' or r->>'functionalStatus'<>'New' or r->'billingOnly'<>'false'::jsonb
 or r->'contractorId'<>'null'::jsonb or r->'contractorDispatched'<>'false'::jsonb
 or r->'invoiceCreated'<>'false'::jsonb or r->'billingRecorded'<>'false'::jsonb
 or (r->>'lifecycleVersion')::bigint<>w.lifecycle_version+1 or replay->>'reason'<>'already_applied'
 then raise exception 'Invalid result';end if;
 if (select record-array['status','functional_status','billing_only','billing_ready_at','billing_ready_by','updated_at','lifecycle_version'] from billing_return_before)
 is distinct from (select to_jsonb(x)-array['status','functional_status','billing_only','billing_ready_at','billing_ready_by','updated_at','lifecycle_version'] from public.work_orders x where id=w.id)
 then raise exception 'Unrelated parent fields changed';end if;
 if not exists(select 1 from public.work_orders where id=w.id and billing_ready_at is null and billing_ready_by is null)
 or (select count(*) from public.activities where work_order_id=w.id)<>2
 or not exists(select 1 from public.activities where work_order_id=w.id and event_key='straight_to_billing')
 or not exists(select 1 from public.activities where id=(r->>'activityId')::uuid and event_key='billing_only_returned_to_dispatch'
   and author_id=auth.uid() and is_staff_only and is_staff_override and not requires_7eleven_sync and not requires_contractor_attention)
 or exists(select 1 from public.invoices where work_order_id=w.id)
 or exists(select 1 from public.work_order_visits where work_order_id=w.id)
 or exists(select 1 from public.work_order_assignment_history where work_order_id=w.id)
 then raise exception 'Unexpected side effects or lost attribution';end if;
 begin perform ${call(f,{operation:op,note:"'changed'"})};raise exception 'Changed payload accepted';exception when sqlstate 'PT409' then null;end;
 begin update public.activities set text='Synthetic tamper' where id=(r->>'activityId')::uuid;
 raise exception 'Mutable audit';exception when insufficient_privilege then null;end;`,{email});
 pass(`authorized atomic return, preserved history, no dispatch/financial/visit side effects, immutable replay: ${email}`);
}

const reject=(label,{before='',changes={},code='23514',blocker,email,role}={})=>{
 const f=billingDispatchFixtureSql();
 run(f,`${blocker?`c:=public.get_billing_dispatch_return_v1(w.id);if c->>'blocker' is distinct from ${q(blocker)} then raise exception 'Unexpected context blocker %',c->>'blocker';end if;`:''}
 begin perform ${call(f,changes)};exception when others then code:=sqlstate;message:=sqlerrm;end;
 if code is distinct from ${q(code)} then raise exception 'Expected ${code}, got %: %',code,message;end if;`,{
 before:before.replaceAll('$WORK',q(f.work)),email,role,
 after:`do $check$ begin
 if (select record from billing_return_before) is distinct from (select to_jsonb(x) from public.work_orders x where id=${q(f.work)})
 or exists(select 1 from public.activities where work_order_id=${q(f.work)} and event_key='billing_only_returned_to_dispatch')
 or exists(select 1 from public.work_order_lifecycle_operations where work_order_id=${q(f.work)} and command_kind='billing_return_to_dispatch')
 then raise exception 'Rejected command changed state';end if;end;$check$;`});pass(label);
};
for(const [label,changes] of [['confirmation required',{confirmed:'false'}],['null confirmation',{confirmed:'null'}],
 ['bounded details',{note:"repeat('x',351)"}],['control characters',{note:"E'line\\nline'"}],
 ['missing operation',{operation:'null::uuid'}]])reject(label,{changes,code:'22023'});
for(const key of ['assignment','cycle','lifecycle'])reject(`stale ${key}`,{changes:{[key]:`w.${key==='assignment'?'contractor_assignment_version':key==='cycle'?'workflow_cycle':'lifecycle_version'}+1`},code:'PT409'});
for(const status of ['unassigned','assigned','wip','parts','completed','pending_approval','pending_payment','closed','capital','pending_capital_completion']){
 reject(`ineligible status ${status}`,{before:`update public.work_orders set status=${q(status)} where id=$WORK;`,blocker:'BILLING_RETURN_NOT_ELIGIBLE'});
}
for(const [label,patch,blocker] of [
 ['not billing-only','billing_only=false','BILLING_RETURN_NOT_ELIGIBLE'],
 ['field incomplete',"functional_status='Awaiting Parts'",'BILLING_RETURN_NOT_ELIGIBLE'],
 ['capital flagged','is_capital=true','BILLING_RETURN_NOT_ELIGIBLE'],
 ['closed timestamp',"closed_at='2026-12-01T12:00:00Z'",'BILLING_RETURN_NOT_ELIGIBLE'],
 ['prior cycle','workflow_cycle=1','BILLING_RETURN_NOT_ELIGIBLE'],
 ['assigned contractor',"contractor_id=(select id from public.profiles where email='e2e.company.admin@p1.invalid')",'BILLING_RETURN_FIELD_HISTORY'],
 ['assigned technician',"contractor_id=(select id from public.profiles where email='e2e.company.admin@p1.invalid'),assigned_technician_profile_id=(select id from public.profiles where email='e2e.report.tech@p1.invalid')",'BILLING_RETURN_FIELD_HISTORY'],
 ['prior assignment version',"contractor_id=(select id from public.profiles where email='e2e.company.admin@p1.invalid')",'BILLING_RETURN_FIELD_HISTORY'],
 ['actual work start',"start_time='2026-12-01T12:00:00Z'",'BILLING_RETURN_FIELD_HISTORY'],
 ['actual work end',"end_time='2026-12-01T12:00:00Z'",'BILLING_RETURN_FIELD_HISTORY'],
 ])reject(label,{before:`update public.work_orders set ${patch} where id=$WORK;`
   +(label==='prior assignment version'?"update public.work_orders set contractor_id=null where id=$WORK;":'')
   +(label.startsWith('assigned ')||label==='prior assignment version'?"update public.work_orders set status='pending_invoice',functional_status='Completed' where id=$WORK;":''),blocker});
for(const type of ['staff','contractor'])for(const state of ['draft','submitted','approved','paid'])for(const deleted of [false,true]){
 const contractor="(select id from public.profiles where email='e2e.company.admin@p1.invalid')";
 reject(`${deleted?'deleted':'active'} ${type} ${state} invoice preserved`,{before:
 (type==='contractor'?`update public.work_orders set contractor_id=${contractor} where id=$WORK;`:'')+
 `insert into public.invoices(work_order_id,num,invoice_type,contractor_id,state,invoice_date,total,deleted_at,created_at)
 select $WORK,'SYNTHETIC-PROTECTED-INVOICE',${q(type)},${type==='contractor'?contractor:'null'},${q(state)},'2026-12-01',100,
 ${deleted?"'2026-12-02T00:00:00Z'::timestamptz":'null'},clock_timestamp();`+
 (type==='contractor'?"update public.work_orders set contractor_id=null where id=$WORK;update public.work_orders set status='pending_invoice',functional_status='Completed' where id=$WORK;":''),
 blocker:type==='contractor'?'BILLING_RETURN_FIELD_HISTORY':'BILLING_RETURN_FINANCIAL_HISTORY'});
}
for(const [label,event,deleted] of [['billing event','staff_billing',false],['deleted billing evidence','staff_billing',true],
 ['historical invoice event','invoice_submitted',false]]){
 reject(label,{before:`insert into public.activities(work_order_id,author_id,author_name,text,type,is_staff_only,event_key,deleted_at)
 select $WORK,id,name,'Synthetic historical financial evidence','system',true,${q(event)},${deleted?'now()':'null'}
 from public.profiles where email='e2e.manager@p1.invalid';`,blocker:'BILLING_RETURN_FINANCIAL_HISTORY'});
}
for(const field of ['requires_7eleven_sync'])reject(`pending ${field}`,{before:
 `insert into public.activities(work_order_id,author_id,author_name,text,type,event_key,activity_channel,${field})
 select $WORK,id,name,'Synthetic pending update','note','note',${q(field==='requires_7eleven_sync'?'field_note':'contractor_message')},true
 from public.profiles where email='e2e.manager@p1.invalid';`,blocker:'BILLING_RETURN_PENDING_UPDATES'});
for(const email of ['e2e.direct@p1.invalid','e2e.report.tech@p1.invalid','e2e.controller@p1.invalid','e2e.va.coordinator@p1.invalid']){
 reject(`forbidden actor ${email}`,{email,code:'42501'});
 const f=billingDispatchFixtureSql();run(f,`begin perform public.get_billing_dispatch_return_v1(${q(f.work)});
 exception when others then code:=sqlstate;end;if code is distinct from '42501' then raise exception 'Context access allowed';end if;`,{email});
 pass(`context denied ${email}`);
}
reject('inactive staff',{before:"update public.profiles set active=false where email='e2e.manager@p1.invalid';",code:'42501'});
reject('service-role RPC denied',{role:'service_role',code:'42501'});
{
 const f=billingDispatchFixtureSql();run(f,`begin update public.work_orders set billing_only=false where id=w.id;
 raise exception 'Raw flag bypass allowed';exception when insufficient_privilege then null;end;
 begin insert into public.activities(work_order_id,author_id,text,type,is_staff_only,is_staff_override,event_key)
 values(w.id,auth.uid(),'Synthetic forged recovery','system',true,true,'billing_only_returned_to_dispatch');
 raise exception 'Forged audit allowed';exception when insufficient_privilege then null;end;`);pass('raw billing flag and forged recovery event blocked');
}
if(process.argv.includes('--apply')&&!installed){
 const snapshot=()=>sql(`select jsonb_build_object('work',(select md5(string_agg(to_jsonb(w)::text,'' order by id)) from public.work_orders w),
 'invoices',(select md5(string_agg(to_jsonb(i)::text,'' order by id)) from public.invoices i),
 'visits',(select md5(string_agg(to_jsonb(v)::text,'' order by id)) from public.work_order_visits v),
 'activities',(select md5(string_agg(to_jsonb(a)::text,'' order by id)) from public.activities a))`);
 const before=snapshot();sql(source);assert.equal(snapshot(),before);pass('migration 0194 applied only to disposable localhost; existing records unchanged');
}
console.log(JSON.stringify({passed,project:process.env.P1_E2E_PROJECT_ID,syntheticOnly:true,fixturesRolledBack:true,applied:installed||process.argv.includes('--apply')}));
