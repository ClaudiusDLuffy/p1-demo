import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {linkedBillingSql as sql} from './linked-billing-test-support.mjs';
import {staffCompletionFixtureSql,staffSqlLiteral as q} from './staff-completion-fixtures.mjs';
assert.equal(process.env.P1_E2E_PROJECT_ID,'p1-demo-recursive-20261125-fi5oom');
assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
const installed=sql("select to_regprocedure('public.get_staff_field_completion_v1(text)') is not null")==='t';
const source=readFileSync(new URL('../../supabase/migrations/0192_staff_confirmed_field_completion.sql',import.meta.url),'utf8');
const migration=installed?'':source.replace(/^begin;\s*$/m,'').replace(/commit;\s*$/,'');
const nativeFixtureCount=sql("select count(*) from public.work_orders where id like 'E2E-STAFF-COMP-%'");
const checks=[],pass=label=>{checks.push({label,status:'Pass'});console.log('PASS '+label);};
const auth=(email='e2e.manager@p1.invalid',role='authenticated')=>`select set_config('request.jwt.claims',jsonb_build_object('role',${q(role)},'sub',(select id from public.profiles where email=${q(email)}))::text,true) is not null;set local role ${role};`;
const call=(f,changes={})=>{const v={assignment:'w.contractor_assignment_version',cycle:'w.workflow_cycle',lifecycle:'w.lifecycle_version',operation:q(randomUUID())+'::uuid',visit:f.visit?q(f.visit)+'::uuid':'null::uuid',time:f.visit?"'2026-08-01T11:00:00Z'::timestamptz":'null::timestamptz',confirmed:'true',note:"''",...changes};
 return `public.confirm_staff_field_completion_v1(${q(f.work)},${v.assignment},${v.cycle},${v.lifecycle},${v.operation},${v.visit},${v.time},${v.confirmed},${v.note})`;};
const run=(f,body,{email,role,before='',after=''}={})=>sql('begin;'+migration+f.statement+before+
 `create temporary table staff_completion_snapshot as select to_jsonb(w) as record from public.work_orders w where id=${q(f.work)};`+
 auth(email,role)+`do $probe$ declare w public.work_orders%rowtype;r jsonb;replay jsonb; c jsonb; before_work jsonb; before_invoices jsonb; code text; message text;begin
 select * into w from public.work_orders where id=${q(f.work)};`+body+'end;$probe$;reset role;'+after+'rollback;');
for(const status of ['unassigned','assigned','parts','wip','completed','pending_invoice','pending_approval','pending_payment','capital','pending_capital_completion'])for(const openVisit of [false,true]){
 if(status==='unassigned'&&openVisit)continue;
 const f=staffCompletionFixtureSql({status,openVisit,capital:status.includes('capital'),invoice:true});
 const op=q(randomUUID())+'::uuid',command=call(f,{operation:op});
 const expected=['pending_invoice','pending_approval','pending_payment','capital','pending_capital_completion'].includes(status)?status:'completed';
 run(f,`before_work:=to_jsonb(w);select jsonb_agg(to_jsonb(i) order by id) into before_invoices from public.invoices i where work_order_id=w.id;
 c:=public.get_staff_field_completion_v1(w.id);if (c->>'workOrderId')<>w.id then raise exception 'Bad context';end if;
 r:=${command};replay:=${command};
 if r->>'workOrderStatus'<>${q(expected)} or r->>'functionalStatus'<>'Completed' or (r->>'lifecycleVersion')::bigint<>w.lifecycle_version+1
 or r->'invoiceCreated'<>'false'::jsonb or r->'billingRecorded'<>'false'::jsonb or r->'paymentRecorded'<>'false'::jsonb
 or replay->>'reason'<>'already_applied' then raise exception 'Invalid completion result';end if;
 if before_invoices is distinct from (select jsonb_agg(to_jsonb(i) order by id) from public.invoices i where work_order_id=w.id)
 or (before_work-array['status','functional_status','end_time','updated_at','lifecycle_version']) is distinct from
 (select to_jsonb(x)-array['status','functional_status','end_time','updated_at','lifecycle_version'] from public.work_orders x where id=w.id)
 then raise exception 'Source or financial mutation';end if;
 if (select count(*) from public.activities where work_order_id=w.id and event_key='job_completed')<>1
 or not exists(select 1 from public.activities where work_order_id=w.id and event_key='job_completed' and author_id=auth.uid() and is_staff_override
   and event_data->'staffConfirmed'='true'::jsonb) then raise exception 'Missing attribution';end if;
 if ${openVisit} then
 if not exists(select 1 from public.work_order_visits where id=${f.visit?q(f.visit)+'::uuid':'null::uuid'} and checked_out_by=auth.uid() and check_out_at='2026-08-01T11:00:00Z') then raise exception 'Missing actual checkout';end if;
 else if exists(select 1 from public.work_order_visits where work_order_id=w.id) or exists(select 1 from public.work_orders where id=w.id and end_time is not null) then raise exception 'Invented time or visit';end if;end if;
 begin perform ${call(f,{operation:op,note:"'changed'"})};raise exception 'Changed operation accepted';exception when sqlstate 'PT409' then null;end;
 begin update public.activities set text='Synthetic tamper' where id=(r->>'activityId')::uuid;raise exception 'Audit mutated';exception when insufficient_privilege then null;end;`);
 pass(`staff completion and immutable replay, original assets/assignments/invoice preserved: ${status}/${openVisit?'open visit':'no visit'}`);
}
for(const email of ['e2e.dispatcher@p1.invalid','e2e.backoffice@p1.invalid']){
 const f=staffCompletionFixtureSql({status:'parts'});run(f,`r:=${call(f)};if r->>'functionalStatus'<>'Completed' then raise exception 'Missing completion';end if;`,{email});pass(`authorized actor: ${email}`);
}
const reject=(label,options,changes,expectedCode='22023',config={})=>{
 const f=staffCompletionFixtureSql(options);run(f,`
 begin perform ${call(f,changes)};exception when others then code:=sqlstate;message:=sqlerrm;end;
 if code is distinct from ${q(expectedCode)} then raise exception 'Expected ${expectedCode}, got %: %',code,message;end if;`,{...config,after:`
 do $owner_assert$ begin
 if (select record from staff_completion_snapshot) is distinct from (select to_jsonb(x) from public.work_orders x where id=${q(f.work)})
 or exists(select 1 from public.activities where work_order_id=${q(f.work)} and event_key='job_completed')
 or exists(select 1 from public.work_order_lifecycle_operations where work_order_id=${q(f.work)})
 then raise exception 'Rejected command changed state';end if;end;$owner_assert$;`});pass(label);
};
for(const [label,options,changes,code] of [
 ['confirmation required',{}, {confirmed:'false'}],['actual checkout required',{openVisit:true},{time:'null::timestamptz'}],
 ['checkout cannot precede visit',{openVisit:true},{time:"'2026-08-01T09:00:00Z'::timestamptz"}],
 ['future time rejected',{}, {time:"clock_timestamp()+interval '1 day'"}],['infinite time rejected',{}, {time:"'infinity'::timestamptz"}],
 ['long note rejected',{}, {note:"repeat('x',351)"}],['control note rejected',{}, {note:"E'line\\nline'"}],
 ['stale assignment',{}, {assignment:'w.contractor_assignment_version+1'},'PT409'],
 ['stale workflow',{}, {cycle:'w.workflow_cycle+1'},'PT409'],['stale lifecycle',{}, {lifecycle:'w.lifecycle_version+1'},'PT409'],
 ['wrong visit',{openVisit:true},{visit:q(randomUUID())+'::uuid'},'PT409'],['unexpected new visit',{openVisit:true},{visit:'null::uuid'},'PT409'],
 ['closed work',{status:'closed'}, {},'PT409'],['billing-only work',{billingOnly:true},{},'PT409'],
 ['already finished',{status:'completed',functionalStatus:'Completed'},{},'PT409'],
 ])reject(label,options,changes,code);
for(const email of ['e2e.direct@p1.invalid','e2e.report.tech@p1.invalid','e2e.controller@p1.invalid']){
 reject(`forbidden actor: ${email}`,{}, {},'42501',{email});
 const f=staffCompletionFixtureSql();run(f,`begin perform public.get_staff_field_completion_v1(w.id);exception when others then code:=sqlstate;end;
 if code is distinct from '42501' then raise exception 'Context access allowed';end if;`,{email});pass(`context denied: ${email}`);
}
reject('inactive staff denied',{}, {},'42501',{before:"update public.profiles set active=false where email='e2e.manager@p1.invalid';"});
reject('service role denied',{}, {},'42501',{role:'service_role'});
{
 const f=staffCompletionFixtureSql({status:'wip',openVisit:true,functionalStatus:'Completed'});
 run(f,`r:=${call(f)};if r->>'functionalStatus'<>'Completed' then raise exception 'Stranded visit not closed';end if;`);pass('already-complete field work with stranded visit needs explicit actual checkout');
}
assert.equal(sql("select count(*) from public.work_orders where id like 'E2E-STAFF-COMP-%'"),nativeFixtureCount,'Native fixture transactions must roll back');
let applied=installed;
if(process.argv.includes('--apply')&&!installed){
 const baseline=sql(`select jsonb_build_object('work',(select md5(string_agg(to_jsonb(w)::text,'' order by id)) from public.work_orders w),
 'visits',(select md5(string_agg(to_jsonb(v)::text,'' order by id)) from public.work_order_visits v),
 'invoices',(select md5(string_agg(to_jsonb(i)::text,'' order by id)) from public.invoices i))`);
 sql(source);assert.equal(sql(`select jsonb_build_object('work',(select md5(string_agg(to_jsonb(w)::text,'' order by id)) from public.work_orders w),
 'visits',(select md5(string_agg(to_jsonb(v)::text,'' order by id)) from public.work_order_visits v),
 'invoices',(select md5(string_agg(to_jsonb(i)::text,'' order by id)) from public.invoices i))`),baseline);
 applied=true;pass('0192 applied only to documented disposable local DB, without data repair or historic mutations');
}
const result={passed:checks.length,checks,migration:'0192',applied,project:process.env.P1_E2E_PROJECT_ID,syntheticOnly:true,fixturesRolledBack:true};
if(process.env.P1_STAFF_COMPLETION_DIR)writeFileSync(process.env.P1_STAFF_COMPLETION_DIR+'/native-results.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result));
