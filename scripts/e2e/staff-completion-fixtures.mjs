import {randomUUID} from 'node:crypto';
import {linkedBillingSql as sql} from './linked-billing-test-support.mjs';
export const staffSqlLiteral=value=>value===null?'null':`'${String(value).replaceAll("'","''")}'`;
export function staffCompletionFixtureSql({status='wip',openVisit=false,functionalStatus='Work in Progress',capital=false,billingOnly=false,invoice=false}={}){
 const f={work:`E2E-STAFF-COMP-${randomUUID().slice(0,8)}`,visit:openVisit?randomUUID():null,invoice:invoice?randomUUID():null};
 f.statement=`insert into public.work_orders(id,status,functional_status,contractor_id,assigned_technician_profile_id,
   store_number,store_state,store_timezone,summary,is_capital,billing_only,asset_make,asset_model,asset_serial)
 select ${staffSqlLiteral(f.work)},${staffSqlLiteral(capital&&invoice&&status==='pending_capital_completion'?'capital':status)},${staffSqlLiteral(functionalStatus)},
   ${status==='unassigned'?'null':'c.id'},t.id,'E2E001','TX','America/Chicago','Synthetic staff-confirmed completion',${capital},${billingOnly},
   'Synthetic preserved make','Synthetic preserved model','SYNTHETIC-PRESERVED-SERIAL'
 from public.profiles c,public.profiles t where c.email='e2e.company.admin@p1.invalid' and t.email='e2e.report.tech@p1.invalid';`;
 if(openVisit)f.statement+=`insert into public.work_order_visits(id,work_order_id,contractor_id,checked_in_by,check_in_at)
 select ${staffSqlLiteral(f.visit)},id,contractor_id,contractor_id,'2026-08-01T10:00:00Z' from public.work_orders where id=${staffSqlLiteral(f.work)};`;
 if(invoice)f.statement+=`insert into public.invoices(id,work_order_id,num,invoice_type,document_kind,state,invoice_date,subtotal,total)
 values(${staffSqlLiteral(f.invoice)},${staffSqlLiteral(f.work)},'SYNTHETIC-STAFF-BILL-${f.work}','staff','${capital?'capital_quote':'invoice'}','draft','2026-08-01',100,100);
 insert into public.invoice_lines(invoice_id,position,type,description,qty,rate,is_taxable)
 values(${staffSqlLiteral(f.invoice)},1,'Labor','Synthetic preserved invoice',1,100,false);`;
 if(capital&&invoice&&status==='pending_capital_completion')f.statement+=`update public.work_orders set status='pending_capital_completion' where id=${staffSqlLiteral(f.work)};`;
 return f;
}
export function staffCompletionFixture(options){const f=staffCompletionFixtureSql(options);sql(f.statement);return f;}
// Viewing notes legitimately advances their read marker and row updated_at.
// Keep every financial, assignment, actual-time and lifecycle field exact.
export function staffCompletionSnapshot(f){return JSON.parse(sql(`select jsonb_build_object('work',to_jsonb(w)-array['staff_notes_seen_at','updated_at'],
 'visits',coalesce((select jsonb_agg(to_jsonb(v) order by id) from public.work_order_visits v where work_order_id=w.id),'[]'::jsonb),
 'invoices',coalesce((select jsonb_agg(to_jsonb(i) order by id) from public.invoices i where work_order_id=w.id),'[]'::jsonb),
 'lines',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.invoice_lines l join public.invoices i on i.id=l.invoice_id where i.work_order_id=w.id),'[]'::jsonb),
 'activities',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at,a.id) from public.activities a where work_order_id=w.id),'[]'::jsonb))
 from public.work_orders w where id=${staffSqlLiteral(f.work)}`));}
