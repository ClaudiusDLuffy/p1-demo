import type { PriorityAlertEvent, PriorityAlertScope, PriorityAlertWorkOrder } from "./data";

export const priorityAlertTestUser = "11111111-1111-4111-8111-111111111111";
export const priorityAlertTestCompany = "22222222-2222-4222-8222-222222222222";
export function priorityAlertFixture(index = 1) {
  const id = `33333333-3333-4333-8333-${String(index).padStart(12, "0")}`;
  const activityId = `44444444-4444-4444-8444-${String(index).padStart(12, "0")}`;
  const workOrderId = `SYNTHETIC-P1-${index}`;
  const scope: PriorityAlertScope = { contractorAccountId: priorityAlertTestCompany,
    organizationId: "55555555-5555-4555-8555-555555555555", accessLevel: "report_only", canLeadTeam: false };
  const event: PriorityAlertEvent = { id, work_order_id: workOrderId, external_work_order_id: workOrderId,
    previous_priority: "p3", reported_priority: "p1", outcome: "escalated",
    source_received_at: "2026-12-21T01:00:00+00:00", created_at: "2026-12-21T01:01:00.123456+00:00", activity_id: activityId,
    work_order: { id: workOrderId }, activity: { id: activityId, work_order_id: workOrderId,
      event_key: "work_order_priority_escalated", workflow_cycle: 0, contractor_assignment_version: 1,
      created_at: "2026-12-21T01:01:00.123456+00:00", deleted_at: null } };
  const workOrder: PriorityAlertWorkOrder = { id: workOrderId, contractor_id: priorityAlertTestCompany,
    priority: "p1", status: "assigned", functional_status: "Dispatched", deleted_at: null,
    workflow_cycle: 0, contractor_assignment_version: 1, contractor_assignment_started_at: "2026-12-20T00:00:00+00:00",
    store_number: "TEST001", response_breach_at: "2026-12-20T02:00:00+00:00", resolution_breach_at: "2026-12-20T04:00:00+00:00" };
  return { scope, event, workOrder };
}
