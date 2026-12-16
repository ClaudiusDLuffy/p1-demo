import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {linkedBillingSql as sql} from './linked-billing-test-support.mjs';
import {capitalFixture,capitalContext,requestCall,readActor,quote} from './capital-review-fixtures.mjs';

// Only for the documented disposable localhost project. No real work-order data.
export function existingCapitalFixture({stage='capital',source='email_intake',contents=true}={}) {
 const f=capitalFixture({source}),r=requestCall(f);readActor(r.call);f.request=r.id;
 readActor(`public.flag_work_order_capital_v1(${quote(f.work)},1,0,0)`,'e2e.manager@p1.invalid');
 if(contents){
  f.quote=randomUUID();
  sql(`insert into public.invoices(id,num,work_order_id,invoice_type,document_kind,state,invoice_date,subtotal,sales_tax,total,created_by)
   values(${quote(f.quote)},${quote('SYNTHETIC-CR-'+f.quote.slice(0,8))},${quote(f.work)},'staff','capital_quote','submitted',current_date,100,0,100,
   (select id from public.profiles where email='e2e.manager@p1.invalid'));
   insert into public.invoice_lines(invoice_id,position,type,description,qty,rate,is_taxable)
   values(${quote(f.quote)},1,'Parts/Hardware','Synthetic compressor',1,100,false);`);
 }
 if(['pending_capital_completion','authorized','active_visit'].includes(stage)) {
  assert.ok(contents);
  readActor(`public.mark_staff_invoice_billed(${quote(f.quote)},auth.uid())`,'e2e.manager@p1.invalid','service_role');
  if(stage!=='pending_capital_completion')readActor(`to_jsonb(public.resume_capital_work(${quote(f.work)}))`,'e2e.manager@p1.invalid');
  if(stage==='active_visit'){
   const c=capitalContext(f);
   readActor(`public.start_work_order_visit_v1(${quote(f.work)},${c.assignmentVersion},${c.workflowCycle},${c.lifecycleVersion},${quote(randomUUID())},now()-interval '1 minute','Synthetic authorized capital visit')`);
  }
 }
 return f;
}
export function existingApprovalCall(f,{id=randomUUID(),note='',confirmed=true,context=capitalContext(f,'e2e.manager@p1.invalid',f.request)}={}) {
 return {id,context,call:`public.approve_existing_capital_request_v1(${quote(f.work)},${context.assignmentVersion},${context.workflowCycle},${context.lifecycleVersion},${quote(f.request)},${quote(id)},${quote(note)},${confirmed})`};
}
export function existingCapitalSnapshot(f) {
 return JSON.parse(sql(`select jsonb_build_object('parent',to_jsonb(w),
 'visits',(select coalesce(jsonb_agg(to_jsonb(v) order by id),'[]') from public.work_order_visits v where work_order_id=w.id),
 'invoices',(select coalesce(jsonb_agg(to_jsonb(i) order by id),'[]') from public.invoices i where work_order_id=w.id),
 'lines',(select coalesce(jsonb_agg(to_jsonb(l) order by l.id),'[]') from public.invoice_lines l join public.invoices i on i.id=l.invoice_id where i.work_order_id=w.id),
 'parts',(select coalesce(jsonb_agg(to_jsonb(p) order by id),'[]') from public.wo_parts p where work_order_id=w.id),
 'activities',(select coalesce(jsonb_agg(to_jsonb(a) order by id),'[]') from public.activities a where work_order_id=w.id))
 from public.work_orders w where id=${quote(f.work)}`));
}
