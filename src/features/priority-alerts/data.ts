import { z } from "zod";
import { AppError } from "../../lib/errors/AppError";
import { PRIORITY_ALERT_PAGE_SIZE, priorityAlertSchema, priorityAlertsPageSchema,
  priorityAlertTimestamp, priorityAlertWorkOrderId, type PriorityAlertsPage } from "./contracts";

export const PRIORITY_ALERT_OPERATIONAL_STATUSES = ["unassigned", "assigned", "wip", "parts", "capital", "pending_capital_completion"] as const;
export const priorityAlertScopeSchema = z.object({ contractorAccountId: z.uuid(),
  organizationId: z.uuid().nullable(), accessLevel: z.enum(["company_admin", "invoice", "report_only"]), canLeadTeam: z.boolean() });
export type PriorityAlertScope = z.infer<typeof priorityAlertScopeSchema>;
export const priorityAlertProfileSchema = z.object({ id: z.uuid(), role: z.literal("contractor"), active: z.literal(true) });
const version = z.number().int().nonnegative();
export const priorityAlertWorkOrderSchema = z.object({
  id: priorityAlertWorkOrderId, contractor_id: z.uuid().nullable(), priority: z.string(), status: z.string(),
  functional_status: z.string().nullable(), deleted_at: priorityAlertTimestamp.nullable(),
  workflow_cycle: version, contractor_assignment_version: version,
  contractor_assignment_started_at: priorityAlertTimestamp.nullable(),
  store_number: z.string().max(100).nullable(), response_breach_at: priorityAlertTimestamp.nullable(),
  resolution_breach_at: priorityAlertTimestamp.nullable(),
});
export type PriorityAlertWorkOrder = z.infer<typeof priorityAlertWorkOrderSchema>;
export const priorityAlertEventSchema = z.object({
  id: z.uuid(), work_order_id: priorityAlertWorkOrderId, external_work_order_id: priorityAlertWorkOrderId,
  previous_priority: z.enum(["p2", "p3", "p4", "p5"]), reported_priority: z.literal("p1"), outcome: z.literal("escalated"),
  source_received_at: priorityAlertTimestamp, created_at: priorityAlertTimestamp, activity_id: z.uuid(),
  work_order: z.object({ id: priorityAlertWorkOrderId }),
  activity: z.object({ id: z.uuid(), work_order_id: priorityAlertWorkOrderId, event_key: z.literal("work_order_priority_escalated"),
    workflow_cycle: version, contractor_assignment_version: version, created_at: priorityAlertTimestamp,
    deleted_at: priorityAlertTimestamp.nullable() }),
});
export type PriorityAlertEvent = z.infer<typeof priorityAlertEventSchema>;
const cursorSchema = z.object({ at: priorityAlertTimestamp, id: z.uuid() }).strict();
export function parsePriorityAlertCursor(raw: string | null) {
  if (raw === null) return null;
  try {
    if (!/^[A-Za-z0-9_-]{1,1024}$/.test(raw)) throw new Error();
    return cursorSchema.parse(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")));
  } catch { throw new AppError("INVALID_CURSOR"); }
}

/** The existing atomic intake receipt is the durable notification source.
 * Private email/audit content is never returned. Current actor-RLS reads, not
 * the service-side join, authorize every returned work order. */
export function projectPriorityAlerts(events: PriorityAlertEvent[], authorizedWorkOrders: PriorityAlertWorkOrder[],
  scope: PriorityAlertScope): PriorityAlertsPage {
  const workOrders = new Map(authorizedWorkOrders.map(workOrder => [workOrder.id, workOrder]));
  const items = [];
  const seen = new Set<string>();
  for (const event of events.slice(0, PRIORITY_ALERT_PAGE_SIZE)) {
    const workOrder = workOrders.get(event.work_order_id);
    if (!workOrder || event.work_order.id !== workOrder.id || workOrder.deleted_at !== null
      || workOrder.contractor_id !== scope.contractorAccountId || workOrder.priority !== "p1"
      || !PRIORITY_ALERT_OPERATIONAL_STATUSES.some(status => status === workOrder.status)
      || workOrder.functional_status === "Completed" || workOrder.functional_status === "Cancelled"
      || event.activity.id !== event.activity_id || event.activity.work_order_id !== workOrder.id
      || event.activity.deleted_at !== null || event.activity.workflow_cycle !== workOrder.workflow_cycle
      || event.activity.contractor_assignment_version !== workOrder.contractor_assignment_version
      || workOrder.contractor_assignment_started_at === null
      || Date.parse(event.activity.created_at) < Date.parse(workOrder.contractor_assignment_started_at)
      || seen.has(workOrder.id)) continue;
    seen.add(workOrder.id);
    items.push(priorityAlertSchema.parse({ id: event.id, workOrderId: workOrder.id,
      workOrderNumber: event.external_work_order_id, storeNumber: workOrder.store_number,
      previousPriority: event.previous_priority, newPriority: "p1", receivedAt: event.source_received_at,
      responseDueAt: workOrder.response_breach_at, resolutionDueAt: workOrder.resolution_breach_at }));
  }
  const hasMore = events.length > PRIORITY_ALERT_PAGE_SIZE;
  const last = events[PRIORITY_ALERT_PAGE_SIZE - 1];
  return priorityAlertsPageSchema.parse({ items, hasMore,
    nextCursor: hasMore ? Buffer.from(JSON.stringify({ at: last.created_at, id: last.id })).toString("base64url") : null });
}
