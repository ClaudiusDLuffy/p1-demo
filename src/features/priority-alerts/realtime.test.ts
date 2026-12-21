import assert from "node:assert/strict";
import test from "node:test";
import { createRealtimeBatcher } from "../../lib/realtime/realtimeBatcher";
import { foregroundRealtimePlan, matchesRealtimePlan, planRealtimeEvent } from "../../lib/realtime/realtimeInvalidationPlan";
import { observerFixture, routingEvent, testTimer } from "../../lib/realtime/realtimeTestSupport";
import { PORTAL_REALTIME_TABLES } from "../../lib/realtimeInvalidation";
import { priorityAlertsKey } from "./contracts";

const actor = { id: "synthetic-contractor", role: "contractor", active: true, contractorAccountId: "company-a" };
test("work-order and assignment changes refresh only this actor's priority notices", () => {
  for (const table of ["work_orders", "work_order_technician_assignments", "profiles", "contractor_technicians"]) {
    const plan = planRealtimeEvent(routingEvent(table), actor);
    assert.equal(matchesRealtimePlan(priorityAlertsKey(actor), plan, actor), true);
    assert.equal(matchesRealtimePlan(priorityAlertsKey({ ...actor, id: "other" }), plan, actor), false);
  }
  assert.equal(matchesRealtimePlan(priorityAlertsKey(actor), foregroundRealtimePlan, actor), true);
  assert.equal(PORTAL_REALTIME_TABLES.some(table => String(table) === "email_priority_escalation_events"), false);
});
test("50 repeated priority updates produce one refetch, no other-actor or provider invalidation", async () => {
  const key = priorityAlertsKey(actor); const other = priorityAlertsKey({ ...actor, id: "other" });
  const f = observerFixture([key, other, ["financial-notifications", actor.id, actor.role, "queue"]]); const clock = testTimer();
  const batcher = createRealtimeBatcher({ client: f.client, actor, visible: () => true, online: () => true, timer: clock.timer });
  try {
    for (let i = 0; i < 50; i++) batcher.add(routingEvent("work_orders", "SYNTHETIC-WO"));
    await batcher.flush(); assert.equal(f.calls.get(JSON.stringify(key)), 1); assert.equal(f.total(), 1);
    batcher.stop(); await batcher.refresh(); assert.equal(f.total(), 1);
  } finally { batcher.stop(); f.close(); }
});
