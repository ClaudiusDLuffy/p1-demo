import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {linkedBillingSql as sql,linkedBillingConcurrentSql as concurrent} from './linked-billing-test-support.mjs';
import {actorSql,readActor,quote,capitalFixture,capitalContext,requestCall,reviewCall} from './capital-review-fixtures.mjs';
import {existingCapitalFixture,existingApprovalCall,existingCapitalSnapshot as snapshot} from './existing-capital-review-fixtures.mjs';
assert.equal(process.env.P1_E2E_PROJECT_ID,'p1-demo-recursive-20261125-fi5oom');
assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
const checks=[],manager='e2e.manager@p1.invalid';
const check=(label,fn)=>{fn();checks.push(label);};
function reject(call,expected,label,email=manager,role='authenticated'){
 sql(actorSql(`do $test$ begin begin perform ${call}; raise exception 'Unexpected success'; exception when others then
 if sqlstate<>${quote(expected)} and sqlerrm<>${quote(expected)} then raise exception 'Wrong rejection for %: % %',${quote(label)},sqlstate,sqlerrm; end if;
 end; end; $test$`,email,role));checks.push(label);
}
const pending=f=>Number(sql(`select count(*) from public.work_order_capital_review_requests where work_order_id=${quote(f.work)} and state='pending'`));
for(const stage of ['capital','pending_capital_completion','authorized','active_visit'])for(const source of ['manual','email_intake']){
 const f=existingCapitalFixture({stage,source}),before=snapshot(f),c=capitalContext(f,manager,f.request),original=c.requests[0];
 assert.equal(original.canApprove,false);assert.equal(original.canRecordExistingCapital,true);
 const v=existingApprovalCall(f,{note:'Verified existing capital decision; retain current work.'});
 // Browser tests may create other synthetic requests concurrently. A repeatable
 // read snapshot measures this command's own global count delta without that noise.
 const counted=sql(actorSql(`select jsonb_build_object('count',public.get_capital_review_alert_count_v1());
  select ${v.call};select jsonb_build_object('count',public.get_capital_review_alert_count_v1())`,manager)
  .replace('begin;','begin isolation level repeatable read;')).split('\n').filter(x=>x.startsWith('{')).map(x=>JSON.parse(x));
 const receipt=counted[1];assert.equal(counted.length,3);
 assert.equal(receipt.applied,true);assert.equal(receipt.approvalMode,'existing_capital_preserved');assert.equal(receipt.workOrderChanged,false);
 assert.equal(receipt.lifecycleVersion,c.lifecycleVersion);assert.equal(receipt.workOrderStatus,c.workOrderStatus);
 assert.equal(receipt.request.state,'approved');assert.equal(receipt.request.canRecordExistingCapital,false);
 assert.equal(receipt.request.canApprove,false);assert.equal(receipt.request.reviewerName,'Synthetic Manager');
 assert.ok(Date.parse(receipt.request.reviewedAt)>=Date.parse(original.createdAt));
 for(const key of ['id','workOrderId','contractorId','assignmentVersion','workflowCycle','requestedBy','requesterName','reason','createdAt'])
  assert.deepEqual(receipt.request[key],original[key],`Immutable origin ${key}`);
 assert.equal(pending(f),0);assert.equal(counted[2].count,counted[0].count-1);
 assert.deepEqual(snapshot(f),before,'Complete parent, quote/line, visits and activities preserved');
 assert.equal(readActor(v.call,manager).applied,false);assert.deepEqual(snapshot(f),before);
 assert.equal(capitalContext(f).requests[0].state,'approved');
 reject(existingApprovalCall(f).call,'PT409',`${stage}/${source}: another operation cannot replace decision`);
 reject(v.call.replace("'Verified existing capital decision; retain current work.'","'Changed note'"),'PT409',`${stage}/${source}: payload replay mismatch`);
 reject(v.call,'PT409',`${stage}/${source}: actor replay mismatch`,'e2e.dispatcher@p1.invalid');
 checks.push(`${stage}/${source}: decision, immutable origin, current attribution, alert decrement, exact snapshot, replay and contractor read`);
}
for(const email of [manager,'e2e.dispatcher@p1.invalid','e2e.backoffice@p1.invalid'])check(`${email}: active operational staff allowed`,()=>{
 const f=existingCapitalFixture({contents:false});const before=snapshot(f);readActor(existingApprovalCall(f).call,email);assert.deepEqual(snapshot(f),before);
});
for(const status of ['parts','completed','pending_invoice','pending_approval','pending_payment'])check(`Existing capital stage ${status} preserved`,()=>{
 const f=existingCapitalFixture({contents:false});sql(`update public.work_orders set status=${quote(status)} where id=${quote(f.work)}`);
 const before=snapshot(f);readActor(existingApprovalCall(f).call,manager);assert.deepEqual(snapshot(f),before);
});
{
 const f=existingCapitalFixture({contents:false}),v=existingApprovalCall(f),before=snapshot(f);
 for(const email of ['e2e.direct@p1.invalid','e2e.report.tech@p1.invalid','e2e.company.admin@p1.invalid','e2e.controller@p1.invalid','e2e.va.coordinator@p1.invalid'])
  reject(v.call,'42501',`${email}: decision-only review denied`,email);
 for(const role of ['anon','service_role'])reject(v.call,'42501',`${role}: RPC execution denied`,manager,role);
 sql(`begin;update public.profiles set active=false where email=${quote(manager)};${actorSql(`do $test$ begin begin perform ${v.call};raise exception 'Unexpected success';exception when insufficient_privilege then null;end;end;$test$`,manager).replace(/^begin;/,'').replace(/commit;$/,'')}rollback;`);
 checks.push('Inactive staff rejected');assert.deepEqual(snapshot(f),before);assert.equal(pending(f),1);
 for(const options of [{confirmed:false},{note:'x'.repeat(1001)},{note:'bad\x01control'}])reject(existingApprovalCall(f,options).call,'22023','Invalid confirmation/note rejected');
 for(const [key,value] of [['assignmentVersion',-1],['workflowCycle',-1],['lifecycleVersion',-1],['lifecycleVersion','null']])
  reject(existingApprovalCall(f,{context:{...v.context,[key]:value}}).call,'22023',`Invalid ${key} rejected`);
 for(const key of ['assignmentVersion','workflowCycle','lifecycleVersion'])reject(existingApprovalCall(f,{context:{...v.context,[key]:v.context[key]+1}}).call,'PT409',`Stale ${key} rejected`);
 reject(v.call.replace(quote(f.request),quote(randomUUID())),'P0002','Foreign request ID rejected');
 assert.deepEqual(snapshot(f),before);assert.equal(pending(f),1);
}
for(const [label,change,code] of [
 ['closed',"status='closed',closed_at=now()",'23514'],['deleted',"deleted_at=now()",'P0002'],
 ['billing-only',"billing_only=true",'23514'],['non-capital',"is_capital=false",'23514'],
 ['assignment',"contractor_id=(select id from public.profiles where email='e2e.company.admin@p1.invalid'),contractor_assignment_version=2",'PT409'],['cycle',"workflow_cycle=1",'PT409'],
 ['foreign-contractor',"contractor_id=(select id from public.profiles where email='e2e.company.admin@p1.invalid')",'PT409']]){
 const f=existingCapitalFixture({contents:false});sql(`update public.work_orders set ${change} where id=${quote(f.work)}`);
 const before=snapshot(f),w=before.parent;
 const v=existingApprovalCall(f,{context:{assignmentVersion:w.contractor_assignment_version,workflowCycle:w.workflow_cycle,lifecycleVersion:w.lifecycle_version}});
 reject(v.call,code,`${label}: approval excluded`);assert.deepEqual(snapshot(f),before);assert.equal(pending(f),1);
}
check('Pending assignment-transfer capability excluded without forging transfer history',()=>{
 const f=existingCapitalFixture({contents:false}),before=snapshot(f);
 assert.equal(sql(`select public.capital_review_existing_work_eligible(jsonb_populate_record(null::public.work_orders,
  to_jsonb(w)||'{"assignment_transfer_pending_visit":true}'::jsonb)) from public.work_orders w where id=${quote(f.work)}`),'f');
 assert.deepEqual(snapshot(f),before);
});
{
 const f=capitalFixture(),r=requestCall(f);readActor(r.call);f.request=r.id;const before=snapshot(f);
 reject(existingApprovalCall(f).call,'23514','Ordinary non-capital request cannot use decision-only command');
 assert.deepEqual(snapshot(f),before);const result=readActor(reviewCall(f,r.id).call,manager);
 assert.equal(result.workOrderStatus,'capital');assert.equal(result.lifecycleVersion,1);assert.equal(result.approvalMode,undefined);assert.equal(pending(f),0);
 checks.push('Normal approve-and-flag still increments lifecycle exactly once');
 const g=existingCapitalFixture({contents:false}),v=reviewCall(g,g.request);
 reject(v.call,'23514','Legacy flag-and-approve cannot reflag existing capital');
 const b=snapshot(g);readActor(reviewCall(g,g.request,{decision:'declined',note:'Continue current authorized scope.'}).call,manager);assert.deepEqual(snapshot(g),b);
 checks.push('Existing capital decline remains available without changing parent');
}
{
 const f=existingCapitalFixture({contents:false}),v=existingApprovalCall(f);readActor(v.call,manager);
 sql(`update public.work_orders set status='parts' where id=${quote(f.work)}`);
 reject(v.call,'PT409','Replay cannot silently acknowledge changed parent version');
 const g=existingCapitalFixture({contents:false}),before=snapshot(g);
 reject(existingApprovalCall(g,{id:v.id}).call,'23505','Cross-request operation reuse rejected atomically');assert.deepEqual(snapshot(g),before);assert.equal(pending(g),1);
 for(const cmd of [`update public.work_order_capital_review_requests set reason='Forged' where id=${quote(f.request)}`,
  `delete from public.work_order_capital_review_requests where id=${quote(f.request)}`,
  `insert into public.capital_review_transition_guards values(txid_current(),${quote(f.request)},auth.uid(),'review')`]){
  sql(actorSql(`do $test$ begin begin ${cmd};raise exception 'Unexpected success';exception when insufficient_privilege then null;end;end;$test$`,manager));
  checks.push('Raw decision/origin/private guard mutation denied');
 }
 assert.equal(sql('select count(*) from public.capital_review_transition_guards'),'0');
}
check('Nonempty contractor bill, quote lines, received part and active authorized visit are all preserved',()=>{
 const f=existingCapitalFixture({stage:'active_visit'}),bill=randomUUID();
 sql(`insert into public.wo_parts(work_order_id,description,part_number,qty,status)
  values(${quote(f.work)},'Synthetic replacement part','SYNTHETIC-CR-PART',1,'received');
  insert into public.invoices(id,num,work_order_id,invoice_type,document_kind,state,contractor_id,invoice_date,subtotal,sales_tax,total)
  values(${quote(bill)},${quote('SYNTHETIC-CONTRACTOR-'+bill.slice(0,8))},${quote(f.work)},'contractor','invoice','approved',
   (select id from public.profiles where email='e2e.direct@p1.invalid'),current_date,45,0,45);
  insert into public.invoice_lines(invoice_id,position,type,description,qty,rate)
  values(${quote(bill)},1,'Labor','Synthetic contractor repair',1,45);`);
 const before=snapshot(f);assert.equal(before.parts.length,1);assert.equal(before.invoices.length,2);assert.equal(before.lines.length,2);assert.equal(before.visits.length,1);
 readActor(existingApprovalCall(f).call,manager);assert.deepEqual(snapshot(f),before);
});
for(const sameOperation of [false,true]){
 const f=existingCapitalFixture({contents:false}),before=snapshot(f),a=existingApprovalCall(f),b=sameOperation?a:existingApprovalCall(f);
 const results=await Promise.all([concurrent(actorSql('select '+a.call,manager)),concurrent(actorSql('select '+b.call,manager))]);
 assert.equal(results.filter(x=>x.code===0).length,sameOperation?2:1);assert.equal(pending(f),0);assert.deepEqual(snapshot(f),before);
 if(sameOperation){const receipts=results.map(x=>JSON.parse(x.output.split('\n').at(-1)));assert.equal(receipts.filter(x=>x.applied).length,1);}
 checks.push(sameOperation?'Concurrent same operation: one decision plus safe replay':'Concurrent competing operations: one winner, immutable decision');
}
const result={syntheticOnly:true,checks:checks.length,passed:checks};
if(process.env.P1_CAPITAL_REQUEST_AUDIT_DIR)writeFileSync(process.env.P1_CAPITAL_REQUEST_AUDIT_DIR+'existing-capital-sql-results.json',JSON.stringify(result,null,2));
console.log(JSON.stringify({passed:true,checks:checks.length,syntheticOnly:true}));
