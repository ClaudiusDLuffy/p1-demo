import assert from "node:assert/strict";
import test from "node:test";
import {
  CONTRACTOR_ACTIVE_WORK_ORDER_SORT,
  canFlagWorkOrderCapital,
  getWorkOrderActionReasons,
  getWorkOrderProgressSteps,
  isInternalWorkOrderActivity,
  prioritizePendingSevenElevenUpdates,
  resolveWorkOrderClosedBy,
  sortWorkOrders,
  workOrderHasPendingSevenElevenSync,
  workOrderNeedsAction,
} from "./workOrderView";

test("contractor active queues default to newest received calls", () => {
  assert.equal(CONTRACTOR_ACTIVE_WORK_ORDER_SORT, "newest");
});

test("nullable priorities retain their last-place fallback and stable ties", () => {
  const rows = [{ id: "null", priority: null }, { id: "missing" }, { id: "p1", priority: "p1" }, { id: "p4", priority: "p4" }];
  assert.deepEqual(sortWorkOrders(rows, "priority").map(row => row.id), ["p1", "p4", "null", "missing"]);
  assert.equal(rows[0].id, "null", "sorting does not mutate caller data");
});

test("capital review can start from every open non-capital status", () => {
  for (const status of [
    "assigned",
    "wip",
    "parts",
    "completed",
    "pending_invoice",
    "pending_approval",
  ]) {
    assert.equal(canFlagWorkOrderCapital({ status }), true, status);
  }
  assert.equal(canFlagWorkOrderCapital({ status: "unassigned" }), false);
  assert.equal(canFlagWorkOrderCapital({ status: "capital" }), false);
  assert.equal(canFlagWorkOrderCapital({ status: "closed" }), false);
});

test("staff action reasons cover operational and billing follow-up", () => {
  assert.deepEqual(
    getWorkOrderActionReasons({
      status: "unassigned",
      hasUnreadNotes: true,
      pendingSevenElevenSyncCount: 1,
    }, true),
    ["Assignment needed", "Unread activity", "7-Eleven update pending"],
  );
  assert.deepEqual(
    getWorkOrderActionReasons({ status: "pending_invoice" }, true),
    ["Invoice needed"],
  );
});

test("contractors only receive their explicit action requests", () => {
  assert.equal(
    workOrderNeedsAction({ status: "assigned", pendingContractorAttentionCount: 1 }, false),
    true,
  );
  assert.equal(
    workOrderNeedsAction({ status: "unassigned", hasUnreadNotes: true }, false),
    false,
  );
});

test("closed work orders never remain action-required", () => {
  assert.equal(
    workOrderNeedsAction({
      status: "closed",
      hasUnreadNotes: true,
      pendingSevenElevenSyncCount: 3,
    }, true),
    false,
  );
});

test("an overdue SLA does not make an otherwise active work order action-required", () => {
  assert.deepEqual(
    getWorkOrderActionReasons({
      status: "wip",
      resolutionBreachAt: "2026-07-25T13:26:00.000Z",
    }, true),
    [],
  );
});

test("pending 7-Eleven updates are detected immediately on active work", () => {
  assert.equal(workOrderHasPendingSevenElevenSync({ functionalStatus: "Completed", pendingSevenElevenSyncCount: 2 }), true);
  assert.equal(workOrderHasPendingSevenElevenSync({ status: "closed", hasPendingSevenElevenSync: true }), true);
  assert.equal(workOrderHasPendingSevenElevenSync({ status: "wip", pendingSevenElevenSyncCount: 2 }), true);
  assert.equal(workOrderHasPendingSevenElevenSync({ status: "parts", hasPendingSevenElevenSync: true }), true);
  assert.equal(workOrderHasPendingSevenElevenSync({ functionalStatus: "Completed", pendingSevenElevenSyncCount: 0 }), false);
});

test("pending 7-Eleven updates rise first without changing the selected order within groups", () => {
  const sorted = sortWorkOrders([
    { id: "ordinary-newest", createdAt: "2026-08-06T15:00:00Z" },
    { id: "sync-oldest", createdAt: "2026-08-06T13:00:00Z", status: "wip", pendingSevenElevenSyncCount: 1 },
    { id: "sync-newest", createdAt: "2026-08-06T14:00:00Z", status: "parts", pendingSevenElevenSyncCount: 1 },
  ], "newest");

  assert.deepEqual(
    prioritizePendingSevenElevenUpdates(sorted).map(row => row.id),
    ["sync-newest", "sync-oldest", "ordinary-newest"],
  );
});

test("started work advances progress even when no ETA was entered", () => {
  assert.deepEqual(
    getWorkOrderProgressSteps({
      status: "wip",
      contractor: "pro_ops",
      dispatchedAt: "2026-07-25T09:27:00.000Z",
      startTime: "2026-07-27T13:45:00.000Z",
    }).slice(0, 4),
    [
      { label: "Created", done: true },
      { label: "Dispatched", done: true },
      { label: "Work started", done: true },
      { label: "Asset captured", done: false },
    ],
  );
});

test("an authoritative pending count keeps the 7-Eleven progress step open", () => {
  const steps = getWorkOrderProgressSteps({
    status: "pending_invoice",
    contractor: "pro_ops",
    startTime: "2026-07-27T13:45:00.000Z",
    assetMake: "True",
    assetModel: "T-49",
    assetSerial: "SERIAL-1",
    pendingSevenElevenSyncCount: 1,
  }, [{
    requiresSevenElevenSync: true,
    syncedToSevenElevenAt: "2026-07-27T15:00:00.000Z",
  }]);

  assert.deepEqual(
    steps.find(step => step.label === "7-Eleven updated"),
    { label: "7-Eleven updated", done: false },
  );
});

test("confirmed completion is shown without inventing missing start or equipment records", () => {
  const steps = getWorkOrderProgressSteps({ status: "pending_invoice", functionalStatus: "Completed" });
  assert.deepEqual(steps.find(step => step.label === "Work started"), { label: "Work started", done: false });
  assert.deepEqual(steps.find(step => step.label === "Asset captured"), { label: "Asset captured", done: false });
  assert.deepEqual(steps.find(step => step.label === "Completed"), { label: "Completed", done: true });
  assert.deepEqual(steps.find(step => step.label === "7-Eleven updated"), { label: "7-Eleven updated", done: false });
  assert.deepEqual(steps.find(step => step.label === "Closed"), { label: "Closed", done: false });
});

test("missing metadata never implies completion when field work is still unfinished", () => {
  const steps = getWorkOrderProgressSteps({ status: "pending_invoice", functionalStatus: "Work in Progress" });
  assert.deepEqual(steps.find(step => step.label === "Completed"), { label: "Completed", done: false });
});

test("reassignment activity is private even for legacy rows", () => {
  assert.equal(
    isInternalWorkOrderActivity({
      text: "Reassigned from Pro-Ops to Derek Starnes by P1 Service.",
      eventKey: "assignment",
      isStaffOnly: false,
    }),
    true,
  );
  assert.equal(
    isInternalWorkOrderActivity({
      text: "Assignment changed.",
      eventKey: "work_order_reassigned",
    }),
    true,
  );
});

test("identity-bearing assignment activity is private", () => {
  assert.equal(
    isInternalWorkOrderActivity({
      text: "Dispatched to Pro-Ops.",
      eventKey: "assignment",
      isStaffOnly: false,
    }),
    true,
  );
});

test("ordinary operational activity remains contractor-visible", () => {
  assert.equal(
    isInternalWorkOrderActivity({
      text: "Checked in and started work.",
      eventKey: "check_in",
      isStaffOnly: false,
    }),
    false,
  );
});

test("closed-by attribution comes from the actual closure rather than payables activity", () => {
  assert.equal(resolveWorkOrderClosedBy([
    {
      author: "Emily Barnhart",
      eventKey: "invoice_export_confirmed",
      text: "Contractor bill #460 entered in QuickBooks by Emily Barnhart.",
    },
    {
      author: "System",
      eventKey: "status_change",
      text: "Work order closed by Lynzy Nicole.",
    },
  ]), "Lynzy Nicole");
});

test("closed-by attribution supports atomic no-invoice and billing closures", () => {
  assert.equal(resolveWorkOrderClosedBy([{
    author: "Gustavo Quintero",
    eventKey: "work_order_closed_without_invoice",
    eventData: { action: "closed_without_invoice" },
    text: "Work order closed without an invoice by Gustavo Quintero.",
  }]), "Gustavo Quintero");

  assert.equal(resolveWorkOrderClosedBy([{
    author: "Emily Barnhart",
    eventKey: "staff_billing",
    eventData: { action: "billed_to_7_eleven" },
    text: "P1 invoice #714 billed to 7-Eleven. Work order closed.",
  }]), "Emily Barnhart");

  assert.equal(resolveWorkOrderClosedBy([{
    author: "Lynzy Nicole",
    eventKey: "work_order_follow_up_closed_without_additional_billing",
    eventData: { action: "closed_without_additional_billing" },
    text: "Reopened follow-up closed by Lynzy Nicole with no additional billing.",
  }]), "Lynzy Nicole");
});

test("closed-by attribution does not guess from unrelated system activity", () => {
  assert.equal(resolveWorkOrderClosedBy([{
    author: "Emily Barnhart",
    eventKey: "system",
    text: "Contractor bill #460 entered in QuickBooks by Emily Barnhart.",
  }]), null);
});

test("external billing has distinct internal closure attribution", () => {
  const activity = { author: "Synthetic Billing Staff", eventKey: "work_order_billed_externally",
    text: "Billed outside the portal in QuickBooks." };
  assert.equal(resolveWorkOrderClosedBy([activity]), "Synthetic Billing Staff");
  assert.equal(isInternalWorkOrderActivity(activity), true);
});

test("recorded-billing reconciliation attributes the repair to staff and stays internal", () => {
  const reconciliation = { author: "Synthetic Reconciliation Staff", eventKey: "work_order_billing_closeout_reconciled",
    text: "Closed against existing recorded billing, without billing again." };
  const originalBill = { author: "Synthetic Original Billing Staff", eventKey: "staff_billing",
    eventData: { action: "billed_to_7_eleven" } };
  assert.equal(resolveWorkOrderClosedBy([reconciliation, originalBill]), "Synthetic Reconciliation Staff");
  assert.equal(isInternalWorkOrderActivity(reconciliation), true);
});
