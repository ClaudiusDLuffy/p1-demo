import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {linkedBillingSql as sql,linkedBillingConcurrentSql} from './linked-billing-test-support.mjs';
import {staffCompletionFixtureSql,staffCompletionFixture,staffCompletionSnapshot,staffSqlLiteral as q} from './staff-completion-fixtures.mjs';
assert.equal(process.env.P1_E2E_PROJECT_ID,'p1-demo-recursive-20261125-fi5oom');
assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
const checks=[],pass=label=>{checks.push({label,status:'Pass'});console.log('PASS '+label);};
const auth=(email='e2e.manager@p1.invalid')=>`select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',(select id from public.profiles where email=${q(email)}))::text,true) is not null;set local role authenticated;`;
const context=f=>JSON.parse(sql(`select jsonb_build_object('assignment',contractor_assignment_version,'cycle',workflow_cycle,'lifecycle',lifecycle_version) from public.work_orders where id=${q(f.work)}`));
const command=(f,c,operation,overrides={})=>{const v={visit:f.visit?q(f.visit)+'::uuid':'null::uuid',time:f.visit?"'2026-08-01T11:00:00Z'::timestamptz":'null::timestamptz',note:"''",...overrides};return `public.confirm_staff_field_completion_v1(${q(f.work)},${c.assignment},${c.cycle},${c.lifecycle},${q(operation)}::uuid,${v.visit},${v.time},true,${v.note})`;};
function rejection(label,{options={},before='',overrides={},email,code='PT409'}={}){
 const f=staffCompletionFixtureSql(options),op=randomUUID();
 sql(`begin;${f.statement}${before.replaceAll('TARGET_WORK',q(f.work))}
 create temporary table prior_state as select to_jsonb(w) as data from public.work_orders w where id=${q(f.work)};
 ${auth(email)}do $test$ declare w public.work_orders%rowtype;c text;m text;begin
 select * into w from public.work_orders where id=${q(f.work)};
 begin perform ${command(f,{assignment:'w.contractor_assignment_version',cycle:'w.workflow_cycle',lifecycle:'w.lifecycle_version'},op,overrides)};
 exception when others then c:=sqlstate;m:=sqlerrm;end;
 if c is distinct from ${q(code)} then raise exception 'Expected ${code}: %, %',c,m;end if;end;$test$;reset role;
 do $owner_assert$ begin if (select data from prior_state) is distinct from (select to_jsonb(w) from public.work_orders w where id=${q(f.work)})
 or exists(select 1 from public.work_order_lifecycle_operations where work_order_id=${q(f.work)}) then raise exception 'Rejected command mutated state';end if;end;$owner_assert$;rollback;`);pass(label);
}
rejection('pending receiving transfer cannot be consumed as completion',{before:`insert into public.work_order_assignment_operations(operation_id,work_order_id,actor_id,actor_role,command_family,payload)
 select '99999999-9999-4999-8999-999999999999',id,contractor_id,'authenticated','transition','{"synthetic":true}'::jsonb from public.work_orders where id=TARGET_WORK;
 update public.work_orders set assignment_transfer_pending_visit=true,assignment_transfer_operation_id='99999999-9999-4999-8999-999999999999' where id=TARGET_WORK;`,code:'23514'});
rejection('VA coordinator cannot confirm field completion',{email:'e2e.va.coordinator@p1.invalid',code:'42501'});
rejection('checkout before a later recorded visit rejected',{options:{openVisit:true},before:`insert into public.work_order_visits(work_order_id,contractor_id,checked_in_by,checked_out_by,check_in_at,check_out_at)
 select id,contractor_id,contractor_id,contractor_id,'2026-07-31T10:00:00Z','2026-07-31T11:00:00Z' from public.work_orders where id=TARGET_WORK;`,overrides:{time:"'2026-07-30T11:00:00Z'::timestamptz"},code:'22023'});
{
 const f=staffCompletionFixtureSql();sql(`begin;${f.statement}${auth()}do $probe$ declare n integer;c text;begin
 begin update public.work_orders set functional_status='Completed' where id=${q(f.work)};raise exception 'Raw completion accepted';exception when insufficient_privilege then null;end;
 begin insert into public.activities(work_order_id,author_id,author_name,text,type,event_key,is_staff_override,event_data)
 select ${q(f.work)},id,name,'Synthetic forged completion','note','job_completed',true,'{"staffConfirmed":true}'::jsonb from public.profiles where email='e2e.manager@p1.invalid';
 raise exception 'Forged staff completion accepted';exception when insufficient_privilege then null;end;end;$probe$;rollback;`);pass('raw completion and forged lifecycle attribution denied');
}
assert.equal(sql(`select has_function_privilege('authenticated','public.confirm_staff_field_completion_v1(text,integer,integer,bigint,uuid,uuid,timestamptz,boolean,text)','execute')
 and not has_function_privilege('anon','public.confirm_staff_field_completion_v1(text,integer,integer,bigint,uuid,uuid,timestamptz,boolean,text)','execute')
 and not has_function_privilege('service_role','public.confirm_staff_field_completion_v1(text,integer,integer,bigint,uuid,uuid,timestamptz,boolean,text)','execute')
 and not has_table_privilege('authenticated','public.work_order_lifecycle_operations','insert')`),'t');pass('RPC ACLs and private lifecycle ledger capabilities preserved');
for(const sameOperation of [true,false]){
 const f=staffCompletionFixture({openVisit:true,invoice:true}),c=context(f),op=randomUUID(),before=staffCompletionSnapshot(f);
 const calls=[command(f,c,op),command(f,c,sameOperation?op:randomUUID())];
 const results=await Promise.all(calls.map(call=>linkedBillingConcurrentSql(`begin;${auth()}select ${call};commit;`)));
 assert.equal(results.filter(r=>r.code===0).length,sameOperation?2:1);
 const after=staffCompletionSnapshot(f);assert.equal(after.activities.filter(a=>a.event_key==='job_completed').length,1);assert.equal(after.visits.length,1);
 assert.deepEqual(after.invoices,before.invoices);assert.deepEqual(after.lines,before.lines);
 const beforeReplay=staffCompletionSnapshot(f);
 assert.throws(()=>sql(`begin;${auth('e2e.dispatcher@p1.invalid')}select ${command(f,c,op)};rollback;`),error=>String(error.stderr).includes('Operation identity was reused'));
 assert.deepEqual(staffCompletionSnapshot(f),beforeReplay);
 pass(sameOperation?'concurrent same-operation requests replay one completion':'concurrent distinct operations allow one completion');
 pass('operation replay cannot be stolen by a different authorized staff actor');
}
const result={passed:checks.length,checks,syntheticOnly:true,concurrencyFixturesRetained:true};
if(process.env.P1_STAFF_COMPLETION_DIR)writeFileSync(process.env.P1_STAFF_COMPLETION_DIR+'/adversarial-results.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result));
