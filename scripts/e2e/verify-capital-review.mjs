import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {linkedBillingSql as sql,linkedBillingConcurrentSql as concurrent} from './linked-billing-test-support.mjs';
import {quote,actorSql,readActor,capitalFixture,capitalContext,requestCall,reviewCall,capitalSnapshot,assertOperationalUnchanged} from './capital-review-fixtures.mjs';
const checks=[];
assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
function reject(call,expected,label,email='e2e.direct@p1.invalid'){
 sql(actorSql(`do $test$ begin begin perform ${call}; raise exception 'Unexpected success'; exception when others then
 if sqlstate<>${quote(expected)} and sqlerrm<>${quote(expected)} then raise exception 'Wrong rejection for %: % %',${quote(label)},sqlstate,sqlerrm; end if;
 end; end; $test$`,email));checks.push(label);
}
for(const source of ['manual','email_intake']){
 const f=capitalFixture({source}),before=capitalSnapshot(f),r=requestCall(f);
 const saved=readActor(r.call);assert.equal(saved.applied,true);assert.equal(saved.request.state,'pending');
 assertOperationalUnchanged(before,capitalSnapshot(f));assert.equal(readActor(r.call).applied,false);
 reject(requestCall(f,{id:r.id,reason:'Conflicting changed reason',context:r.context}).call,'PT409','Operation ID cannot change payload');
 reject(requestCall(f).call,'CAPITAL_REVIEW_ALREADY_PENDING','One pending request per assignment');
 const manager=capitalContext(f,'e2e.manager@p1.invalid',r.id);assert.equal(manager.requests[0].canApprove,true);
 const review=reviewCall(f,r.id,{decision:'declined',note:'Repair can proceed under the existing scope.'});
 assert.equal(readActor(review.call,'e2e.manager@p1.invalid').request.state,'declined');
 assertOperationalUnchanged(before,capitalSnapshot(f));assert.equal(readActor(review.call,'e2e.manager@p1.invalid').applied,false);
 assert.equal(capitalContext(f).requests[0].reviewNote,'Repair can proceed under the existing scope.');
 assert.equal(capitalContext(f).canRequest,true);
 const second=requestCall(f,{reason:'New inspection evidence: unit is beyond repair.'});readActor(second.call);
 const approve=reviewCall(f,second.id);const approved=readActor(approve.call,'e2e.manager@p1.invalid');
 assert.equal(approved.workOrderStatus,'capital');assert.equal(approved.lifecycleVersion,approve.context.lifecycleVersion+1);
 assert.equal(readActor(approve.call,'e2e.manager@p1.invalid').applied,false);
 assert.equal(readActor(second.call).request.state,'approved','Lost request response after review returns actual decision');
 assert.equal(capitalSnapshot(f).parent.contractor_id,before.parent.contractor_id);
 assert.equal(capitalContext(f).canRequest,false);
 reject(reviewCall(f,second.id,{decision:'declined',note:'Competing staff decision'}).call,'CAPITAL_REVIEW_ALREADY_REVIEWED','Immutable one-time decision','e2e.dispatcher@p1.invalid');
 checks.push(`${source}: request/replay/read/decline/re-request/approval/replay; parent unchanged until approval`);
}
for(const email of ['e2e.manager@p1.invalid','e2e.dispatcher@p1.invalid','e2e.backoffice@p1.invalid']){
 const f=capitalFixture(),r=requestCall(f);readActor(r.call);
 const v=reviewCall(f,r.id,{decision:'declined',note:'Continue normal repair work.'});
 readActor(v.call,email);checks.push(`${email}: authorized operational review`);
}
{
 const f=capitalFixture(),before=capitalSnapshot(f);
 for(const reason of ['', '    ', 'abcd', 'x'.repeat(1001), 'bad\x01control'])reject(requestCall(f,{reason}).call,'22023','Invalid request reason');
 assertOperationalUnchanged(before,capitalSnapshot(f));
 readActor(requestCall(f,{reason:"Special & Unicode café\nNew finding <script>safe text</script> "+'x'.repeat(920)}).call);
 checks.push('Boundary long/special/multiline request preserved as text');
 const v=reviewCall(f,capitalContext(f).requests[0].id,{decision:'declined',note:'    '});reject(v.call,'22023','Decline requires reason','e2e.manager@p1.invalid');
 reject(reviewCall(f,capitalContext(f).requests[0].id,{confirmed:false}).call,'22023','Review confirmation required','e2e.manager@p1.invalid');
}
for(const options of [{status:'closed'},{status:'capital',capital:true},{billingOnly:true},{status:'unassigned'}]){
 const f=capitalFixture(options);assert.equal(capitalContext(f).canRequest,false);
 reject(requestCall(f).call,'23514','Ineligible parent rejects request');
}
for(const email of ['e2e.controller@p1.invalid','e2e.va.coordinator@p1.invalid','e2e.company.admin@p1.invalid','e2e.invoice.tech@p1.invalid']){
 const f=capitalFixture(),r=requestCall(f);reject(`public.get_capital_review_context_v1(${quote(f.work)})`,'42501',`${email}: foreign context denied`,email);
 reject(r.call,'42501',`${email}: request denied`,email);readActor(r.call);
 reject(reviewCall(f,r.id).call,'42501',`${email}: review denied`,email);
 reject('public.get_capital_review_alert_count_v1()','42501',`${email}: private alert count denied`,email);
}
{
 const f=capitalFixture({owner:'e2e.company.admin@p1.invalid'});
 assert.equal(capitalContext(f,'e2e.company.admin@p1.invalid').canRequest,true);
 reject(`public.get_capital_review_context_v1(${quote(f.work)})`,'42501','Unassigned technician cannot request company job','e2e.invoice.tech@p1.invalid');
 sql(`update public.work_orders set assigned_technician_profile_id=(select id from public.profiles where email='e2e.invoice.tech@p1.invalid') where id=${quote(f.work)}`);
 assert.equal(capitalContext(f,'e2e.invoice.tech@p1.invalid').canRequest,true);checks.push('Company owner and only authorized assigned technician access');
}
{
 const f=capitalFixture(),r=requestCall(f);readActor(r.call);const review=reviewCall(f,r.id);
 sql(`update public.work_orders set contractor_id=(select id from public.profiles where email='e2e.company.admin@p1.invalid'),contractor_assignment_version=2 where id=${quote(f.work)}`);
 reject(review.call,'PT409','Reassignment prevents stale approval','e2e.manager@p1.invalid');
 reject(`public.get_capital_review_context_v1(${quote(f.work)},${quote(r.id)})`,'42501','Former contractor cannot read request');
 const context=capitalContext(f,'e2e.manager@p1.invalid',r.id);assert.equal(context.requests[0].stale,true);assert.equal(context.requests[0].canApprove,false);
 const before=capitalSnapshot(f);readActor(reviewCall(f,r.id,{decision:'declined',note:'Assignment changed; review current scope.'}).call,'e2e.manager@p1.invalid');
 assertOperationalUnchanged(before,capitalSnapshot(f));checks.push('Staff can resolve old assignment alert without parent changes');
}
{
 const f=capitalFixture(),r=requestCall(f);readActor(r.call);
 const results=await Promise.all([concurrent(actorSql(reviewCall(f,r.id).call.replace(/^/,'select '),'e2e.manager@p1.invalid')),
 concurrent(actorSql('select '+reviewCall(f,r.id,{decision:'declined',note:'Competing review decision.'}).call,'e2e.dispatcher@p1.invalid'))]);
 assert.equal(results.filter(r=>r.code===0).length,1);assert.equal(capitalSnapshot(f).pending,0);checks.push('Concurrent competing staff decisions serialize; one winner');
 const g=capitalFixture(),x=requestCall(g),y=requestCall(g,{context:x.context});
 const requests=await Promise.all([concurrent(actorSql('select '+x.call)),concurrent(actorSql('select '+y.call))]);
 assert.equal(requests.filter(r=>r.code===0).length,1);assert.equal(capitalSnapshot(g).requests,1);checks.push('Concurrent contractor requests create one pending row');
}
{
 const f=capitalFixture(),r=requestCall(f);readActor(r.call);
 for(const command of [`update public.work_order_capital_review_requests set reason='Forged reason' where id=${quote(r.id)}`,
 `delete from public.work_order_capital_review_requests where id=${quote(r.id)}`,
 `insert into public.capital_review_transition_guards values(txid_current(),${quote(r.id)},auth.uid(),'review')`]){
  sql(actorSql(`do $test$ begin begin ${command}; raise exception 'Unexpected success'; exception when insufficient_privilege then null; end; end; $test$`,'e2e.manager@p1.invalid'));
 }
 assert.equal(sql('select count(*) from public.capital_review_transition_guards'),'0');checks.push('Raw evidence mutations/private capabilities denied; no leaked guard');
 const page=readActor('public.list_capital_review_inbox_v1(null,1)','e2e.manager@p1.invalid');assert.equal(page.items.length,1);assert.equal(page.hasMore,true);
 const next=readActor(`public.list_capital_review_inbox_v1(${quote(JSON.stringify(page.nextCursor))}::jsonb,1)`,'e2e.manager@p1.invalid');assert.notEqual(page.items[0].id,next.items[0].id);
 for(const cursor of [`'{}'::jsonb`,`'{"createdAt":"infinity","id":"${randomUUID()}"}'::jsonb`])reject(`public.list_capital_review_inbox_v1(${cursor},20)`,'22023','Invalid inbox cursor denied','e2e.manager@p1.invalid');
 checks.push('Bounded keyset inbox pages and persistent count');
}
{
 const f=capitalFixture();
 readActor(`public.start_work_order_visit_v1(${quote(f.work)},1,0,0,${quote(randomUUID())},now()-interval '1 minute','Synthetic inspection visit')`);
 const invoice=randomUUID();sql(`insert into public.invoices(id,num,work_order_id,invoice_type,document_kind,state,contractor_id,invoice_date,subtotal,sales_tax,total)
 values(${quote(invoice)},${quote('SYNTHETIC-CR-'+invoice)},${quote(f.work)},'contractor','invoice','draft',
 (select id from public.profiles where email='e2e.direct@p1.invalid'),current_date,45,0,45);`);
 const before=capitalSnapshot(f);assert.equal(before.visits.length,1);assert.equal(before.invoices.length,1);
 const r=requestCall(f);readActor(r.call);assertOperationalUnchanged(before,capitalSnapshot(f));
 readActor(reviewCall(f,r.id,{decision:'declined',note:'Continue existing authorized repair.'}).call,'e2e.manager@p1.invalid');
 assertOperationalUnchanged(before,capitalSnapshot(f));
 const next=requestCall(f,{reason:'New inspection finding requires replacement review.'});readActor(next.call);
 readActor(reviewCall(f,next.id).call,'e2e.manager@p1.invalid');
 const after=capitalSnapshot(f);assert.deepEqual(after.visits,before.visits);assert.deepEqual(after.invoices,before.invoices);
 assert.equal(after.parent.status,'capital');checks.push('Nonempty active visit and draft invoice preserved through request/decline and existing capital approval');
}
const result={localOnly:true,checks:checks.length,passed:checks};
if(process.env.P1_CAPITAL_REQUEST_AUDIT_DIR)writeFileSync(process.env.P1_CAPITAL_REQUEST_AUDIT_DIR+'sql-results.json',JSON.stringify(result,null,2));
console.log(JSON.stringify({checks:checks.length,passed:true,localOnly:true}));
