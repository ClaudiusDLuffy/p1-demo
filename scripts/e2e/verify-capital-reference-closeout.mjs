import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {linkedBillingSql as sql,linkedBillingConcurrentSql as concurrent} from './linked-billing-test-support.mjs';
import {reportedInvoiceFixture,reportedInvoiceSnapshot} from './reported-invoice-fixtures.mjs';

const checks=[];
const quote=value=>`'${String(value).replaceAll("'","''")}'`;
const json=value=>`${quote(JSON.stringify(value))}::jsonb`;
const actor=(statement,email='e2e.manager@p1.invalid',role='authenticated')=>`begin;
  select set_config('request.jwt.claims',jsonb_build_object('role',${quote(role)},'sub',
    (select id from public.profiles where email=${quote(email)}))::text,true) is not null;
  set local role ${role}; ${statement}; commit;`;
const last=output=>output.split('\n').at(-1);
function context(f){return JSON.parse(sql(`select jsonb_build_object('assignment',contractor_assignment_version,
  'cycle',workflow_cycle,'lifecycle',lifecycle_version,'invoiceVersion',
    (select invoice_version from public.invoices where id=${f.staffInvoice?quote(f.staffInvoice)+'::uuid':'null::uuid'}))
  from public.work_orders where id=${quote(f.work)}`));}
function request(f,patch={},op=randomUUID(),c=context(f)){
  const payload={outcome:'billed',confirmed:true,documentId:f.staffInvoice,invoiceVersion:c.invoiceVersion,
    markQuoteSubmitted:!f.sourceQuote,quoteReference:f.staffInvoice?'':'SYNTHETIC-APPROVED-QUOTE',
    invoiceReference:f.sourceQuote?f.staffNumber:'SYNTHETIC-EXISTING-BILL',billedOn:null,...patch};
  return {op,payload,call:`public.close_out_capital_v1(${quote(f.work)},${c.assignment},${c.cycle},${c.lifecycle},
    ${quote(op)}::uuid,${json(payload)})`};
}
function reject(f,call,expected,label,email,role){
  const before=reportedInvoiceSnapshot(f);
  sql(actor(`do $denied$ begin
    begin perform ${call}; raise exception 'Unexpected success';
    exception when others then
      if sqlerrm is distinct from ${quote(expected)} and sqlstate is distinct from ${quote(expected)} then
        raise exception 'Wrong rejection for %: % %',${quote(label)},sqlstate,sqlerrm;
      end if;
    end;
  end; $denied$`,email,role));
  assert.deepEqual(reportedInvoiceSnapshot(f),before,`Rejected request mutated records: ${label}`);
  checks.push(label);
}
function financials(f){return sql(`select jsonb_agg(jsonb_build_object('id',i.id,'num',num,'date',invoice_date,
  'service',service_date,'due',due_date,'subtotal',subtotal,'tax',sales_tax,'total',total,'qbo',qbo_invoice_id,
  'lines',(select jsonb_agg(to_jsonb(l) order by l.id) from public.invoice_lines l where l.invoice_id=i.id)) order by i.id)
  from public.invoices i where i.work_order_id=${quote(f.work)}`);}

assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
for(const email of ['e2e.manager@p1.invalid','e2e.dispatcher@p1.invalid','e2e.backoffice@p1.invalid']){
  for(const kind of ['capital_external_quote_unrecorded','capital_different_company','capital_final_invoice']){
    const f=reportedInvoiceFixture(kind),before=reportedInvoiceSnapshot(f),money=financials(f),r=request(f);
    const saved=JSON.parse(last(sql(actor(`select ${r.call}`,email))));
    assert.equal(saved.workOrderStatus,'closed');assert.equal(saved.invoiceCreated,false);assert.equal(saved.csvExported,false);
    assert.equal(JSON.parse(last(sql(actor(`select ${r.call}`,email)))).applied,false);
    const after=reportedInvoiceSnapshot(f);assert.equal(after.status,'closed');assert.equal(after.functionalStatus,'Completed');
    assert.equal(after.capitalCloseOutEvents,before.capitalCloseOutEvents+1);assert.equal(after.contractorId,before.contractorId);
    assert.equal(financials(f),money,'Actual invoice dates/amounts/lines must not change');
    const evidence=JSON.parse(sql(`select jsonb_build_object('date',billed_on,'actor',actor_id is not null,
      'closedAt',closed_at is not null,'result',result) from public.work_order_external_billings where work_order_id=${quote(f.work)}`)||'null');
    if(f.sourceQuote){assert.equal(evidence,null);assert.equal(after.billedEvents,before.billedEvents+1);}
    else{
      assert.equal(evidence.date,null);assert.equal(evidence.actor,true);assert.equal(evidence.closedAt,true);
      assert.equal(evidence.result.billingDateNotRecorded,true);assert.equal(evidence.result.billingDateSource,'capital_close_out');
      const read=JSON.parse(last(sql(actor(`select public.get_work_order_external_billing_v1(${quote(f.work)})`,email))));
      assert.equal(read.billedOn,null);assert.equal(read.invoiceReference,r.payload.invoiceReference);
      assert.ok(sql(`select text from public.activities where work_order_id=${quote(f.work)} and event_key='capital_close_out_recorded'`).includes('billing date not recorded'));
    }
    reject(f,request(f,{invoiceReference:'DIFFERENT'},r.op).call,'PT409',`${email} ${kind}: operation identity protected`,email);
    checks.push(`${email} ${kind}: undated close/replay/read; invoice financials preserved`);
  }
}

for(const date of ['2026-01-01','2026-02-30','2999-01-01',42,'','infinity']){
  const f=reportedInvoiceFixture('capital_external_quote_unrecorded'),r=request(f,{billedOn:date});
  if(date==='2026-01-01'){
    sql(actor(`select ${r.call}`));
    assert.equal(sql(`select billed_on::text from public.work_order_external_billings where work_order_id=${quote(f.work)}`),date);
    assert.equal(sql(`select result ? 'billingDateNotRecorded' from public.work_order_external_billings where work_order_id=${quote(f.work)}`),'f');
    checks.push('Legacy caller actual date retained without unknown-date marker');
  }else reject(f,r.call,'CAPITAL_CLOSE_BILLING_REQUIRED',`Invalid/future legacy billing date denied: ${date}`);
}
{
  const f=reportedInvoiceFixture('capital_external_quote_unrecorded'),r=request(f);delete r.payload.billedOn;
  // Build the same command with an omitted optional date, not a supplied default.
  const c=context(f);sql(actor(`select public.close_out_capital_v1(${quote(f.work)},${c.assignment},${c.cycle},${c.lifecycle},${quote(r.op)},${json(r.payload)})`));
  assert.equal(sql(`select billed_on is null from public.work_order_external_billings where work_order_id=${quote(f.work)}`),'t');
  checks.push('Omitted optional date remains unknown');
}
for(const [patch,label] of [[{invoiceReference:''},'Invoice reference remains required'],[{confirmed:false},'Billed confirmation remains required'],
  [{markQuoteSubmitted:false},'External quote submission remains required'],[{quoteReference:''},'External quote reference remains required']]){
  const f=reportedInvoiceFixture('capital_external_quote_unrecorded');
  reject(f,request(f,patch).call,label.includes('Invoice')?'CAPITAL_CLOSE_BILLING_REQUIRED':label.includes('Billed')?'CAPITAL_CLOSE_INVALID_INPUT':'CAPITAL_CLOSE_SUBMISSION_REQUIRED',label);
}
for(const email of ['e2e.direct@p1.invalid','e2e.controller@p1.invalid','e2e.va.coordinator@p1.invalid']){
  const f=reportedInvoiceFixture('capital_external_quote_unrecorded');
  reject(f,request(f).call,'42501',`Forbidden undated capital actor: ${email}`,email);
}
{
  const f=reportedInvoiceFixture('capital_external_quote_unrecorded');
  const r=request(f,{outcome:'send_to_billing',invoiceReference:'',billedOn:null});sql(actor(`select ${r.call}`));
  assert.equal(reportedInvoiceSnapshot(f).status,'pending_invoice');assert.equal(reportedInvoiceSnapshot(f).externalBillings,0);
  checks.push('Unbilled capital stays open without billing evidence');
}
for(const capital of [true,false]){
  const f=reportedInvoiceFixture(capital?'capital_different_company':'regular_billed_still_open'),c=context(f);
  reject(f,`public.record_work_order_external_billing_v1(${quote(f.work)},${c.assignment},${c.cycle},${c.lifecycle},
    gen_random_uuid(),'QuickBooks','SYNTHETIC-EXTERNAL',null,'Synthetic external invoice')`,'EXTERNAL_BILLING_INVALID_INPUT',
    `Direct external billing still requires date, capital=${capital}`);
  reject(f,`public.begin_work_order_lifecycle_command(${quote(f.work)},${c.assignment},${c.cycle},${c.lifecycle},
    gen_random_uuid(),'capital_close_out','{}'::jsonb)`,'42501',`Private capital guard cannot be forged, capital=${capital}`);
}
for(const sameOperation of [true,false]){
  const f=reportedInvoiceFixture('capital_external_quote_unrecorded'),c=context(f),r=request(f);
  const outcomes=await Promise.all([r,request(f,{},sameOperation?r.op:randomUUID(),c)].map(q=>concurrent(actor(`select ${q.call}`))));
  assert.equal(outcomes.filter(x=>x.code===0).length,sameOperation?2:1);
  assert.equal(reportedInvoiceSnapshot(f).externalBillings,1);assert.equal(reportedInvoiceSnapshot(f).capitalCloseOutEvents,1);
  checks.push(sameOperation?'Concurrent identical undated operation replays once':'Concurrent different undated operations admit one closure');
}
console.log(JSON.stringify({passed:checks.length,checks,localOnly:true},null,2));
