import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {linkedBillingSql as sql} from './linked-billing-test-support.mjs';
export const quoteSql=v=>v===null?'null':`'${String(v).replaceAll("'","''")}'`;
export const reportedQuoteLines=[['Travel',1,110],['OT Labor',4,165],['Travel',1,220],['Labor',10,220],
 ['Parts/Hardware',1,236],['Parts/Hardware',1,20],['Parts/Hardware',1,115],['Parts/Hardware',1,850],['Parts/Hardware',15,35],['Parts/Hardware',1,280]]
 .map(([type,qty,rate],i)=>({type,qty,rate,description:`Synthetic reported line ${i+1}`,isTaxable:true,
 sourceInvoiceLineId:null,sourceWorkOrderPartId:null,sourceUnitCost:null,markupPercent:null}));
export function reportedBillingReplica(){
 assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
 const suffix=randomUUID().slice(0,8),work=`E2E-REPRO-CAP-${suffix}`,original=randomUUID(),bill=randomUUID();
 const actor=sql("select id from public.profiles where email='e2e.backoffice@p1.invalid' and active");
 const contractor=sql("select id from public.profiles where email='e2e.direct@p1.invalid' and active");
 assert.match(actor,/^[a-f0-9-]{36}$/);assert.match(contractor,/^[a-f0-9-]{36}$/);
 const lines=reportedQuoteLines.map((l,i)=>`(${quoteSql(original)},${i+1},${quoteSql(l.type)},${quoteSql(l.description)},${l.qty},${l.rate},true)`).join(',');
 sql(`begin;
  insert into public.work_orders(id,status,functional_status,is_capital,store_number,store_state,store_timezone,source,summary,
   contractor_id,contractor_assignment_version,contractor_assignment_started_at,workflow_cycle,lifecycle_version,nte)
  values(${quoteSql(work)},'capital','Work in Progress',true,'E2E001','TX','America/Chicago','email_intake','Synthetic reported quote revision',
   ${quoteSql(contractor)},1,'2026-08-11T23:20:55Z',0,0,1000);
  insert into public.invoices(id,num,work_order_id,invoice_type,state,invoice_date,service_date,due_date,terms,
   store_number,territory,tax_state,tax_rate,subtotal,sales_tax,total,equipment_tag,created_at)
  values(${quoteSql(original)},${quoteSql('SYNTH-ORIGINAL-'+suffix)},${quoteSql(work)},'staff','draft','2026-08-27','2026-08-12','2026-09-26',
   'Net 30','E2E001','Texas','TX',null,5216,326,5542,null,'2026-08-27T22:31:07Z');
  insert into public.invoice_lines(invoice_id,position,type,description,qty,rate,is_taxable) values ${lines};
  insert into public.invoices(id,num,work_order_id,contractor_id,invoice_type,state,invoice_date,subtotal,sales_tax,total,qbo_invoice_id,qbo_synced_at)
  values(${quoteSql(bill)},${quoteSql('SYNTH-PAID-'+suffix)},${quoteSql(work)},${quoteSql(contractor)},'contractor','paid','2026-09-15',420,0,420,'synthetic-qbo-link','2026-09-23T16:14:59Z');
  insert into public.invoice_lines(invoice_id,position,type,description,qty,rate) values
   (${quoteSql(bill)},1,'Truck Charge','Synthetic paid trip',1,60),(${quoteSql(bill)},2,'Labor','Synthetic paid labor',3,120);
  update public.work_orders set status='pending_capital_completion',functional_status='Pending Capital Completion' where id=${quoteSql(work)};
  insert into public.activities(work_order_id,author_name,text,type,event_key,event_data,workflow_cycle,is_staff_only)
  values(${quoteSql(work)},'Synthetic staff','Synthetic approved quote submission','system','capital_quote_submitted',jsonb_build_object('invoiceId',${quoteSql(original)}),0,true);
  commit;`);
 // Exercise the real service command to stamp the historical rate, rather
 // than disabling the tax provenance trigger during synthetic fixture loading.
 const header={num:'SYNTH-ORIGINAL-'+suffix,userTypedNum:true,storeNumber:'E2E001',storeAddress:null,cme:null,
  invoiceDate:'2026-08-27',serviceDate:'2026-08-12',dueDate:'2026-09-26',terms:'Net 30',state:'submitted',territory:'Texas',
  equipmentTag:'7-ELEVEN: Miscellaneous',taxState:'TX',taxMode:'manual_rate',taxRateOverride:6.25,salesTaxOverride:null,
  lines:reportedQuoteLines,sourceInvoiceIds:[]};
 const previous=Number(sql(`select invoice_version from public.invoices where id=${quoteSql(original)}`));
 runReportedBillingCommand(`public.save_staff_billing_invoice_v4(${quoteSql(actor)},${quoteSql(work)},1,0,${quoteSql(original)},${previous},
  ${quoteSql(randomUUID())},${quoteSql(JSON.stringify(header))}::jsonb)`);
 // Historical fixture maintenance only: reproduce a legacy approved v0 row.
 sql(`update public.invoices set state='approved',equipment_tag=null,invoice_version=0 where id=${quoteSql(original)};
  update public.invoices set invoice_version=7 where id=${quoteSql(bill)};
  insert into public.work_order_visits(work_order_id,contractor_id,checked_in_by,checked_out_by,check_in_at,check_out_at)
  values(${quoteSql(work)},${quoteSql(contractor)},${quoteSql(contractor)},${quoteSql(contractor)},'2026-08-12T22:14:00Z','2026-08-13T00:53:00Z');`);
 const version=0;
 const state=JSON.parse(sql(`select jsonb_build_object('av',contractor_assignment_version,'wc',workflow_cycle,'lv',lifecycle_version) from public.work_orders where id=${quoteSql(work)}`));
 const revision=JSON.parse(sql(`begin;
  select set_config('request.jwt.claims',${quoteSql(JSON.stringify({role:'authenticated',sub:actor}))},true) is not null;
  set local role authenticated;
  select public.run_capital_self_service_v1(${quoteSql(work)},${state.av},${state.wc},${state.lv},${quoteSql(randomUUID())},'capital_quote_revision',
   ${quoteSql(JSON.stringify({quoteId:original,invoiceVersion:version,note:'Synthetic reported revision reproduction',confirmed:true}))}::jsonb);commit;`).split('\n').at(-1));
 return {work,original,bill,actor,contractor,revision:revision.invoiceId,
  number:sql(`select num from public.invoices where id=${quoteSql(revision.invoiceId)}`)};
}
export function reportedBillingSnapshot(f){return JSON.parse(sql(`select jsonb_build_object('parent',to_jsonb(w),
 'original',(select to_jsonb(i) from public.invoices i where id=${quoteSql(f.original)}),
 'originalLines',(select jsonb_agg(to_jsonb(l) order by position) from public.invoice_lines l where invoice_id=${quoteSql(f.original)}),
 'paidBill',(select to_jsonb(i) from public.invoices i where id=${quoteSql(f.bill)}),
 'paidBillLines',(select jsonb_agg(to_jsonb(l) order by position) from public.invoice_lines l where invoice_id=${quoteSql(f.bill)}),
 'revision',(select to_jsonb(i) from public.invoices i where id=${quoteSql(f.revision)}),
 'lines',(select jsonb_agg(to_jsonb(l) order by position) from public.invoice_lines l where invoice_id=${quoteSql(f.revision)}))
 from public.work_orders w where id=${quoteSql(f.work)}`));}
export function reportedBillingSave(f,{state='draft',invoice=f.revision,version,operation=randomUUID(),lines=reportedQuoteLines,taxMode='manual_rate',taxRate=8.25}={}){
 const snapshot=reportedBillingSnapshot(f);const v=version??Number(sql(`select invoice_version from public.invoices where id=${quoteSql(invoice)}`));
 const payload={num:invoice===f.revision?f.number:snapshot.original.num,userTypedNum:true,storeNumber:'E2E001',storeAddress:null,cme:null,
 invoiceDate:'2026-12-02',serviceDate:'2026-08-12',dueDate:'2026-09-26',terms:'Net 30',state,territory:'Texas',equipmentTag:'7-ELEVEN: Miscellaneous',
 taxState:'TX',taxMode,salesTaxOverride:null,taxRateOverride:taxMode==='manual_rate'?taxRate:null,lines,sourceInvoiceIds:[]};
 return `public.save_staff_billing_invoice_v4(${quoteSql(f.actor)},${quoteSql(f.work)},${snapshot.parent.contractor_assignment_version},${snapshot.parent.workflow_cycle},
 ${quoteSql(invoice)},${v},${quoteSql(operation)},${quoteSql(JSON.stringify(payload))}::jsonb)`;
}
export function runReportedBillingCommand(call){return JSON.parse(sql(`begin;select set_config('request.jwt.claims','{"role":"service_role"}',true) is not null;
 set local role service_role;select ${call};commit;`).split('\n').at(-1));}
export function reportedClosedReplica(){
 assert.equal(sql("select count(*) from auth.users where email not like '%@p1.invalid'"),'0');
 const suffix=randomUUID().slice(0,8),work=`E2E-REPRO-CLOSED-${suffix}`;
 const contractor=sql("select id from public.profiles where email='e2e.direct@p1.invalid' and active");
 sql(`begin;insert into public.work_orders(id,source,status,functional_status,is_capital,contractor_id,
  contractor_assignment_version,contractor_assignment_started_at,workflow_cycle,lifecycle_version,store_number,store_state,
  store_timezone,summary,start_time,end_time,closed_at,created_at,response_breach_at,resolution_breach_at)
 values(${quoteSql(work)},'email_intake','wip','Work in Progress',false,${quoteSql(contractor)},1,'2026-08-04T19:07:04Z',0,0,
  'E2E001','TX','America/Chicago','Synthetic legacy closed job','2026-08-05T00:00:00Z','2026-08-05T17:00:00Z',null,
  '2026-08-04T18:39:19Z','2026-08-05T00:00:00Z','2026-08-06T00:00:00Z');
 insert into public.work_order_visits(work_order_id,contractor_id,checked_in_by,checked_out_by,check_in_at,check_out_at)
 values(${quoteSql(work)},${quoteSql(contractor)},${quoteSql(contractor)},${quoteSql(contractor)},'2026-08-05T00:00:00Z','2026-08-05T12:49:00Z'),
 (${quoteSql(work)},${quoteSql(contractor)},${quoteSql(contractor)},${quoteSql(contractor)},'2026-08-05T13:30:00Z','2026-08-05T17:00:00Z'),
 (${quoteSql(work)},${quoteSql(contractor)},${quoteSql(contractor)},${quoteSql(contractor)},'2026-08-05T13:30:00Z','2026-08-10T15:34:13Z');
 -- Load visits before the historical close; terminal guards remain enabled.
 update public.work_orders set status='closed',closed_at='2026-08-10T15:34:13Z' where id=${quoteSql(work)};
 commit;`);
 return {work};
}
