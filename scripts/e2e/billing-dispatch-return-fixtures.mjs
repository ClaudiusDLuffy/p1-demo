import {randomUUID} from 'node:crypto';
import {linkedBillingSql as sql} from './linked-billing-test-support.mjs';
export const billingReturnQuote=value=>value===null?'null':`'${String(value).replaceAll("'","''")}'`;
export function billingDispatchFixtureSql(){
 const f={work:`E2E-BILL-RETURN-${randomUUID().slice(0,8)}`};
 f.statement=`insert into public.work_orders(id,status,functional_status,billing_only,billing_ready_at,billing_ready_by,
   store_number,store_state,store_timezone,summary,asset_make,asset_model,asset_serial)
 select ${billingReturnQuote(f.work)},'pending_invoice','Completed',true,'2026-12-01T10:00:00Z',id,
   'E2E001','TX','America/Chicago','Synthetic accidental straight to billing',
   'Synthetic preserved make','Synthetic preserved model','SYNTHETIC-PRESERVED-SERIAL'
 from public.profiles where email='e2e.manager@p1.invalid';
 insert into public.activities(work_order_id,author_id,author_name,text,type,is_staff_only,event_key)
 select ${billingReturnQuote(f.work)},id,name,'Synthetic straight to billing history','system',true,'straight_to_billing'
 from public.profiles where email='e2e.manager@p1.invalid';`;
 return f;
}
export function billingDispatchFixture(){const f=billingDispatchFixtureSql();sql(f.statement);return f;}
export function billingDispatchSnapshot(f){return JSON.parse(sql(`select jsonb_build_object(
 'work',to_jsonb(w)-array['staff_notes_seen_at','updated_at'],
 'invoices',coalesce((select jsonb_agg(to_jsonb(i) order by id) from public.invoices i where work_order_id=w.id),'[]'::jsonb),
 'visits',coalesce((select jsonb_agg(to_jsonb(v) order by id) from public.work_order_visits v where work_order_id=w.id),'[]'::jsonb),
 'history',coalesce((select jsonb_agg(to_jsonb(h) order by id) from public.work_order_assignment_history h where work_order_id=w.id),'[]'::jsonb),
 'activities',coalesce((select jsonb_agg(to_jsonb(a) order by created_at,id) from public.activities a where work_order_id=w.id),'[]'::jsonb))
 from public.work_orders w where id=${billingReturnQuote(f.work)}`));}
