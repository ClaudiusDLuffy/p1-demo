import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {linkedBillingSql as sql,linkedBillingConcurrentSql as concurrent} from './linked-billing-test-support.mjs';
import {billingDispatchFixture,billingDispatchSnapshot as snapshot,billingReturnQuote as q} from './billing-dispatch-return-fixtures.mjs';
assert.equal(process.env.P1_E2E_PROJECT_ID,'p1-demo-recursive-20261125-fi5oom');
assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
let passed=0;const pass=label=>{passed++;console.log('PASS '+label);};
const auth=(email='e2e.manager@p1.invalid')=>`select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',
 (select id from public.profiles where email=${q(email)}))::text,true) is not null;set local role authenticated;`;
const context=f=>snapshot(f).work;
const command=(f,c,op)=>`public.return_billing_only_to_dispatch_v1(${q(f.work)},${c.contractor_assignment_version},${c.workflow_cycle},${c.lifecycle_version},${q(op)},true,'')`;
const recoveryEvents=f=>snapshot(f).activities.filter(a=>a.event_key==='billing_only_returned_to_dispatch');

assert.equal(sql(`select has_function_privilege('authenticated','public.return_billing_only_to_dispatch_v1(text,integer,integer,bigint,uuid,boolean,text)','execute')
 and not has_function_privilege('anon','public.return_billing_only_to_dispatch_v1(text,integer,integer,bigint,uuid,boolean,text)','execute')
 and not has_function_privilege('service_role','public.return_billing_only_to_dispatch_v1(text,integer,integer,bigint,uuid,boolean,text)','execute')
 and not has_function_privilege('authenticated','public.billing_dispatch_return_blocker(public.work_orders,boolean)','execute')
 and not has_table_privilege('authenticated','public.work_order_lifecycle_operations','insert')
 and not has_table_privilege('authenticated','public.work_order_lifecycle_transition_guards','insert')`),'t');
pass('RPC ACLs and private ledger/guard capabilities remain closed');

for(const sameOperation of [true,false]){
 const f=billingDispatchFixture(),before=snapshot(f),c=context(f),op=randomUUID();
 const calls=[command(f,c,op),command(f,c,sameOperation?op:randomUUID())];
 const results=await Promise.all(calls.map(call=>concurrent(`begin;${auth()}select ${call};select pg_sleep(0.2);commit;`)));
 assert.equal(results.filter(r=>r.code===0).length,sameOperation?2:1);
 assert.equal(recoveryEvents(f).length,1);const after=snapshot(f);
 assert.equal(after.work.lifecycle_version,before.work.lifecycle_version+1);assert.equal(after.work.status,'unassigned');
 assert.deepEqual(after.invoices,before.invoices);assert.deepEqual(after.visits,before.visits);
 pass(sameOperation?'simultaneous same-operation requests apply once and replay':'simultaneous different operations allow exactly one recovery');
 const stolen=await concurrent(`begin;${auth('e2e.dispatcher@p1.invalid')}select ${command(f,c,op)};commit;`);
 assert.notEqual(stolen.code,0);assert.match(stolen.error,/BILLING_RETURN_STALE/);assert.deepEqual(snapshot(f),after);
 pass('a different staff account cannot steal an operation replay');
}
{
 const f=billingDispatchFixture(),c=context(f),op=randomUUID();sql(`begin;${auth()}select ${command(f,c,op)};commit;`);
 const returned=context(f);
 sql(`begin;${auth()}select public.transition_work_order_contractor_v1(${q(f.work)},
   (select id from public.profiles where email='e2e.company.admin@p1.invalid'),${returned.contractor_assignment_version},
   ${returned.workflow_cycle},${returned.lifecycle_version},${q(randomUUID())});commit;`);
 const assigned=snapshot(f);assert.equal(assigned.work.status,'assigned');assert.equal(assigned.work.billing_only,false);
 assert.ok(assigned.work.contractor_id);assert.equal(assigned.work.contractor_assignment_version,1);assert.equal(assigned.invoices.length,0);
 const replay=await concurrent(`begin;${auth()}select ${command(f,c,op)};commit;`);
 assert.notEqual(replay.code,0);assert.match(replay.error,/BILLING_RETURN_STALE/);assert.deepEqual(snapshot(f),assigned);
 pass('normal contractor assignment succeeds on the same WO; old recovery retry cannot undo it');
}
{
 const f=billingDispatchFixture(),c=context(f),op=randomUUID(),app=`p1-bill-return-${randomUUID().slice(0,8)}`;
 const invoiceFirst=concurrent(`begin;set local application_name=${q(app)};
 select id from public.work_orders where id=${q(f.work)} for update;
 insert into public.invoices(work_order_id,num,invoice_type,state,invoice_date,total)
 values(${q(f.work)},${q('SYNTHETIC-LOCKED-'+f.work)},'staff','draft','2026-12-01',100);
 select pg_sleep(1.0);commit;`);
 let held=false;const deadline=Date.now()+5000;
 while(Date.now()<deadline){if(sql(`select exists(select 1 from pg_stat_activity where application_name=${q(app)} and wait_event='PgSleep')`)==='t'){held=true;break;}
   await new Promise(resolve=>setTimeout(resolve,30));}
 assert.ok(held,'Task-owned invoice transaction must hold the parent before recovery starts');
 const recovery=concurrent(`begin;${auth()}select ${command(f,c,op)};commit;`);
 const [first,second]=await Promise.all([invoiceFirst,recovery]);assert.equal(first.code,0);assert.notEqual(second.code,0);
 assert.match(second.error,/BILLING_RETURN_FINANCIAL_HISTORY/);const after=snapshot(f);
 assert.equal(after.work.billing_only,true);assert.equal(after.work.status,'pending_invoice');assert.equal(after.invoices.length,1);assert.equal(recoveryEvents(f).length,0);
 pass('invoice committed while correction waits on parent lock blocks recovery without losing the invoice');
}
console.log(JSON.stringify({passed,project:process.env.P1_E2E_PROJECT_ID,syntheticOnly:true,concurrencyFixturesRetained:true}));
