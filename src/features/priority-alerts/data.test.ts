import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "../../lib/errors/AppError";
import { priorityAlertActorAllowed, priorityAlertsKey, priorityAlertsPageSchema } from "./contracts";
import { parsePriorityAlertCursor, priorityAlertEventSchema, projectPriorityAlerts } from "./data";
import { priorityAlertFixture } from "./testSupport";

test("persistent P1 notice projects only public operational fields and current SLA deadlines", () => {
  const { event, workOrder, scope } = priorityAlertFixture();
  const page = projectPriorityAlerts([event], [workOrder], scope);
  assert.equal(page.items.length, 1); assert.equal(page.items[0].previousPriority, "p3");
  assert.equal(page.items[0].resolutionDueAt, workOrder.resolution_breach_at);
  assert.deepEqual(Object.keys(page.items[0]).sort(), ["id", "workOrderId", "workOrderNumber", "storeNumber", "previousPriority", "newPriority", "receivedAt", "responseDueAt", "resolutionDueAt"].sort());
  assert.deepEqual(projectPriorityAlerts([event], [workOrder], scope), page, "relogin reads the same durable notice");
  assert.equal(page.nextCursor, null);
});
test("replayed source event renders once, including duplicated response rows", () => {
  const { event, workOrder, scope } = priorityAlertFixture();
  assert.equal(projectPriorityAlerts([event, event], [workOrder], scope).items.length, 1);
});
for (const [name, change] of Object.entries({
  "former contractor": { contractor_id: "66666666-6666-4666-8666-666666666666" },
  "unassigned": { contractor_id: null }, "manual downgrade": { priority: "p2" },
  "billing": { status: "pending_invoice" }, "closed": { status: "closed" }, "cancelled": { functional_status: "Cancelled" },
  "completed": { functional_status: "Completed" }, "deleted": { deleted_at: "2026-12-21T02:00:00Z" },
  "reopened workflow": { workflow_cycle: 1 }, "company reassignment": { contractor_assignment_version: 2 },
  "missing assignment anchor": { contractor_assignment_started_at: null },
  "notice predates assignment": { contractor_assignment_started_at: "2026-12-21T02:00:00Z" },
})) {
  test(`no stale P1 alert for ${name}`, () => {
    const { event, workOrder, scope } = priorityAlertFixture();
    assert.equal(projectPriorityAlerts([event], [{ ...workOrder, ...change }], scope).items.length, 0);
  });
}
test("RLS-denied technician and deleted/mismatched activity fail closed", () => {
  const { event, workOrder, scope } = priorityAlertFixture();
  assert.equal(projectPriorityAlerts([event], [], scope).items.length, 0);
  for (const activity of [{ ...event.activity, deleted_at: "2026-12-21T02:00:00Z" },
    { ...event.activity, id: "77777777-7777-4777-8777-777777777777" }, { ...event.activity, work_order_id: "SYNTHETIC-OTHER" }]) {
    assert.equal(projectPriorityAlerts([{ ...event, activity }], [workOrder], scope).items.length, 0);
  }
});
test("bounded cursor preserves microseconds and can advance past filtered-out historical rows", () => {
  const fixtures = Array.from({ length: 21 }, (_, i) => priorityAlertFixture(i + 1));
  const page = projectPriorityAlerts(fixtures.map(f => f.event), [], fixtures[0].scope);
  assert.equal(page.items.length, 0); assert.equal(page.hasMore, true);
  assert.deepEqual(parsePriorityAlertCursor(page.nextCursor), { at: fixtures[19].event.created_at, id: fixtures[19].event.id });
  assert.equal(projectPriorityAlerts(fixtures.map(f => f.event), fixtures.map(f => f.workOrder), fixtures[0].scope).items.length, 20);
});
for (const cursor of ["", "invalid", "a".repeat(1025), Buffer.from(JSON.stringify({ at: "x),id.neq.test", id: "bad" })).toString("base64url"),
  Buffer.from(JSON.stringify({ at: "2026-12-21T01:00:00Z", id: "33333333-3333-4333-8333-000000000001", company: "other" })).toString("base64url")]) {
  test(`reject malformed/filter-injection cursor (${cursor.length} characters)`, () => {
    assert.throws(() => parsePriorityAlertCursor(cursor), error => error instanceof AppError && error.code === "INVALID_CURSOR");
  });
}
test("non-P1, unchanged, stale, and malformed receipts are not notification candidates", () => {
  const { event } = priorityAlertFixture();
  for (const change of [{ reported_priority: "p2" }, { previous_priority: "p1" }, { outcome: "stale" },
    { outcome: "unchanged" }, { outcome: "non_operational" }, { activity_id: null }, { source_received_at: "not-a-date" }]) {
    assert.equal(priorityAlertEventSchema.safeParse({ ...event, ...change }).success, false);
  }
});
test("cache keys separate accounts and scope changes; staff and inactive accounts cannot render alerts", () => {
  const actor = { id: "synthetic", role: "contractor", active: true, contractorAccountId: "company-a" };
  assert.equal(priorityAlertActorAllowed(actor), true);
  assert.equal(priorityAlertActorAllowed({ ...actor, active: false }), false);
  assert.equal(priorityAlertActorAllowed({ ...actor, role: "manager" }), false);
  assert.equal(priorityAlertActorAllowed(null), false);
  assert.notDeepEqual(priorityAlertsKey(actor), priorityAlertsKey({ ...actor, contractorAccountId: "company-b" }));
  assert.notDeepEqual(priorityAlertsKey(actor), priorityAlertsKey({ ...actor, id: "other" }));
  assert.equal(priorityAlertsPageSchema.safeParse({ items: [], hasMore: true, nextCursor: null }).success, false);
});
