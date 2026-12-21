import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {linkedBillingSql as sql} from './linked-billing-test-support.mjs';

const quote=value=>`'${String(value).replaceAll("'","''")}'`;
export function priorityAlertBrowserFixture(email='e2e.report.tech@p1.invalid',{priority='p3',status='assigned',functionalStatus='Dispatched'}={}) {
  assert.match(email,/^e2e\.[a-z.]+@p1\.invalid$/);
  assert.ok(['p1','p2','p3','p4','p5'].includes(priority));
  const actor=JSON.parse(sql(`select jsonb_build_object('id',p.id,'company',coalesce(o.canonical_contractor_id,p.id))
    from public.profiles p left join public.organizations o on o.id=p.contractor_organization_id where p.email=${quote(email)};`));
  const work=`SYNTHETIC-P1A-${randomUUID().slice(0,8)}`;
  // Load synthetic history through the same owner-maintenance path as the
  // existing local seed. All API reads below retain normal actor RLS.
  sql(`begin;
    insert into public.work_orders(id,priority,status,functional_status,contractor_id,assigned_technician_profile_id,
      contractor_assignment_version,contractor_assignment_started_at,workflow_cycle,store_number,summary,sla_started_at)
    values(${quote(work)},${quote(priority)},${quote(status)},${quote(functionalStatus)},${quote(actor.company)},${quote(actor.id)},
      1,now()-interval '2 hours',0,'E2E001','Synthetic email priority change',now()-interval '30 minutes'); commit;`);
  return {work,actorId:actor.id,company:actor.company};
}
export function applySyntheticPriorityEmail(f,{priority='p1',key=randomUUID(),receivedAt=null}={}) {
  assert.match(f.work,/^SYNTHETIC-P1A-[a-f0-9]{8}$/);
  assert.ok(['p1','p2','p3','p4','p5'].includes(priority));
  assert.match(key,/^[a-f0-9-]+$/);
  const source=`<synthetic-priority-${key}@example.invalid>`;
  const received=receivedAt||sql('select now()::text;');
  const result=sql(`begin; select set_config('request.jwt.claims','{"role":"service_role"}',true);
    select public.apply_email_work_order_priority_escalation(id,${quote(priority)},${quote(source)},${quote(received)}::timestamptz,
      'Synthetic priority update email',sla_started_at,sla_started_at+interval '2 hours',sla_started_at+interval '4 hours')
      from public.work_orders where id=${quote(f.work)}; commit;`);
  return {result:JSON.parse(result.split('\n').at(-1)),key,receivedAt:received};
}
export function syntheticPrioritySnapshot(f) {
  return JSON.parse(sql(`select jsonb_build_object('priority',priority,'status',status,'slaStart',sla_started_at,
    'responseDue',response_breach_at,'resolutionDue',resolution_breach_at,
    'receipts',(select count(*) from public.email_priority_escalation_events where work_order_id=w.id),
    'events',(select count(*) from public.activities where work_order_id=w.id and event_key='work_order_priority_escalated'),
    'sent',(select count(*) from public.email_priority_escalation_events where work_order_id=w.id and delivery_status='sent'))
    from public.work_orders w where id=${quote(f.work)};`));
}
export function changeSyntheticPriorityParent(f,set) {
  assert.match(f.work,/^SYNTHETIC-P1A-[a-f0-9]{8}$/);
  const changes={complete:"status='pending_invoice',functional_status='Completed'",reopen:'workflow_cycle=workflow_cycle+1',
    // Existing assignment triggers own the counter. Change the actual owner,
    // rather than writing a version which those triggers correctly restore.
    reassign:"contractor_id=(select id from public.profiles where email='e2e.direct@p1.invalid'),assigned_technician_profile_id=null",downgrade:"priority='p2'"};
  assert.ok(Object.hasOwn(changes,set));
  sql(`begin; update public.work_orders set ${changes[set]} where id=${quote(f.work)}; commit;`);
}
