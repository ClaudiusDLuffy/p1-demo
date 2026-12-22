import assert from "node:assert/strict";
import test from "node:test";
import { installSyntheticAppEnvironment } from "./config-test-support/syntheticAppEnvironment";

installSyntheticAppEnvironment();
import {
  createDispatchNotificationPlan,
  createReceivingDispatchNotification,
  createInvoicePaymentHoldNotificationPlan,
  createInvoiceReviewNotificationPlan,
  createWorkOrderPriorityEscalationNotificationPlan,
  createWorkOrderAssignmentRemovalNotificationPlan,
} from "./notificationService";

const workOrder = {
  id: "WOT0000001",
  storeNumber: "12345",
  city: "Dallas",
  state: "TX",
  address: "100 Main St, Dallas, TX",
  priority: "p2",
  summary: "Walk-in cooler not cooling",
};

test("alerts staff and service inbox when a call needs assignment", () => {
  const plan = createDispatchNotificationPlan(
    { workOrder, contractorAssigned: false },
    ["lynzy@p1pros.com", "landryd@phospitality.com"],
  );

  assert.deepEqual(plan.contractorRecipients, []);
  assert.deepEqual(plan.internalRecipients, [
    "lynzy@p1pros.com",
    "landryd@phospitality.com",
    "service@p1pros.com",
  ]);
  assert.equal(plan.ownerSubject, "New TX Call Needs Assignment - WOT0000001");
  assert.match(plan.ownerBody, /waiting for contractor assignment/);
  assert.match(plan.ownerBody, /Contractor: Unassigned/);
});

test("keeps assignment emails scoped to the assigned contractor", () => {
  const plan = createDispatchNotificationPlan(
    {
      workOrder: { ...workOrder, state: "VA" },
      contractorAssigned: true,
      contractorEmail: "pro.ops.inc@gmail.com",
      contractorName: "Pro-Ops",
    },
    ["lynzy@p1pros.com", "landryd@phospitality.com"],
  );

  assert.deepEqual(plan.contractorRecipients, [
    "pro.ops.inc@gmail.com",
    "service@pro-opsinc.com",
  ]);
  assert.deepEqual(plan.internalRecipients, [
    "lynzy@p1pros.com",
    "landryd@phospitality.com",
  ]);
  assert.equal(plan.ownerSubject, "New VA Call Dispatched - WOT0000001");
});

test("deduplicates repeated configured owner emails", () => {
  const plan = createDispatchNotificationPlan(
    { workOrder, contractorAssigned: false },
    [
      "lynzy@p1pros.com",
      "landryd@phospitality.com",
      "landryd@phospitality.com",
    ],
  );

  assert.equal(
    plan.internalRecipients.filter(email => email === "landryd@phospitality.com").length,
    1,
  );
});

test("configured dispatch extras are scoped to the exact assigned primary email", () => {
  process.env.CONTRACTOR_DISPATCH_EXTRA_RECIPIENTS = JSON.stringify({
    "dispatch@example.invalid": ["coordinator@example.invalid"],
    "other@example.invalid": ["other-coordinator@example.invalid"],
  });
  const input = { workOrder, contractorAssigned: true, contractorName: "Synthetic contractor", contractorEmail: "dispatch@example.invalid" };
  assert.deepEqual(createDispatchNotificationPlan(input, []).contractorRecipients, ["dispatch@example.invalid", "coordinator@example.invalid"]);
  assert.deepEqual(createReceivingDispatchNotification(input).recipients, ["dispatch@example.invalid", "coordinator@example.invalid"]);
  assert.deepEqual(createDispatchNotificationPlan({ ...input, contractorEmail: "unrelated@example.invalid" }, []).contractorRecipients, ["unrelated@example.invalid"]);
  assert.deepEqual(createDispatchNotificationPlan({ ...input, contractorEmail: "other@example.invalid" }, []).contractorRecipients, ["other@example.invalid", "other-coordinator@example.invalid"]);
  assert.deepEqual(createDispatchNotificationPlan({ ...input, contractorAssigned: false }, []).contractorRecipients, []);
  assert.deepEqual(createDispatchNotificationPlan({ ...input, contractorEmail: null }, []).contractorRecipients, []);
  assert.deepEqual(createDispatchNotificationPlan(input, ["owner@example.invalid"]).internalRecipients, ["owner@example.invalid"]);
});

test("dispatch recipients deduplicate normalized rules, the primary and legacy extras", () => {
  process.env.CONTRACTOR_DISPATCH_EXTRA_RECIPIENTS = JSON.stringify({
    " PRO.OPS.INC@GMAIL.COM ": ["pro.ops.inc@gmail.com", "SERVICE@PRO-OPSINC.COM", "coordinator@example.invalid", "COORDINATOR@example.invalid"],
  });
  const plan = createDispatchNotificationPlan({ workOrder, contractorAssigned: true, contractorEmail: "Pro.Ops.Inc@Gmail.com" }, []);
  assert.deepEqual(plan.contractorRecipients, ["Pro.Ops.Inc@Gmail.com", "service@pro-opsinc.com", "coordinator@example.invalid"]);
});

test("configured extras do not enter invoice, priority or assignment-removal messages", () => {
  process.env.CONTRACTOR_DISPATCH_EXTRA_RECIPIENTS = JSON.stringify({ "dispatch@example.invalid": ["coordinator@example.invalid"] });
  const review = createInvoiceReviewNotificationPlan({ event: "rejected", recipients: ["dispatch@example.invalid"], invoice: { num: "SYNTHETIC", workOrderId: workOrder.id } });
  const hold = createInvoicePaymentHoldNotificationPlan({ event: "placed", recipients: ["dispatch@example.invalid"], invoice: { num: "SYNTHETIC", workOrderId: workOrder.id }, actorName: "Synthetic staff", reason: "Synthetic reason" });
  const removal = createWorkOrderAssignmentRemovalNotificationPlan({ recipientEmail: "dispatch@example.invalid", transitionType: "unassigned", workOrder });
  const priority = createWorkOrderPriorityEscalationNotificationPlan({ workOrder, previousPriority: "p3", newPriority: "p1", sourceReceivedAt: "2026-12-23T00:00:00Z" }, ["owner@example.invalid"]);
  for (const plan of [review, hold, removal]) assert.deepEqual(plan.recipients, ["dispatch@example.invalid"]);
  assert.equal(priority.recipients.includes("coordinator@example.invalid"), false);
});

test("malformed routing cannot silently send only to the primary or affect unrelated templates", () => {
  process.env.CONTRACTOR_DISPATCH_EXTRA_RECIPIENTS = "not-json";
  assert.throws(() => createReceivingDispatchNotification({ workOrder, contractorEmail: "dispatch@example.invalid" }));
  assert.doesNotThrow(() => createInvoiceReviewNotificationPlan({ event: "rejected", recipients: ["dispatch@example.invalid"], invoice: { num: "SYNTHETIC", workOrderId: workOrder.id } }));
});

test("priority escalation alerts remain internal and identify the operational change", () => {
  const plan = createWorkOrderPriorityEscalationNotificationPlan(
    {
      workOrder: {
        ...workOrder,
        id: "WOT1266375-1",
        externalWorkOrderId: "WOT1266375",
      },
      previousPriority: "p4",
      newPriority: "p1",
      contractorName: "Derek Starnes",
      sourceReceivedAt: "2026-09-02T16:00:00.000Z",
    },
    ["Lynzy@p1pros.com", "lynzy@p1pros.com"],
  );

  assert.deepEqual(plan.recipients, [
    "lynzy@p1pros.com",
    "service@p1pros.com",
  ]);
  assert.equal(plan.subject, "Priority escalated P4 → P1 - WOT1266375");
  assert.match(plan.body, /Previous Priority: P4 Minor/);
  assert.match(plan.body, /New Priority: P1 Critical/);
  assert.match(plan.body, /Contractor at receipt: Derek Starnes/);
  assert.match(plan.body, /Portal reassignment reference: WOT1266375-1/);
  assert.match(plan.body, /existing SLA start time/);
  assert.match(plan.body, /does not restart the clock/);
  assert.doesNotMatch(plan.recipients.join(","), /contractor/i);
});

test("reassignment dispatch keeps the canonical WOT and labels the portal copy", () => {
  const plan = createDispatchNotificationPlan({
    workOrder: {
      ...workOrder,
      id: "WOT0000001-1",
      externalWorkOrderId: "WOT0000001",
    },
    contractorAssigned: true,
    contractorEmail: "contractor@example.com",
  });

  assert.equal(plan.ownerSubject, "New TX Call Dispatched - WOT0000001");
  assert.equal(plan.contractorSubject, "New Work Order Assigned - WOT0000001");
  assert.match(plan.ownerBody, /Work Order: WOT0000001/);
  assert.match(plan.ownerBody, /Portal reassignment reference: WOT0000001-1/);
});

test("assignment removal email is scoped only to the outgoing contractor", () => {
  const plan = createWorkOrderAssignmentRemovalNotificationPlan({
    recipientEmail: " Former.Contractor@Example.com ",
    transitionType: "reassigned",
    workOrder,
  });

  assert.deepEqual(plan.recipients, ["former.contractor@example.com"]);
  assert.equal(
    plan.subject,
    "Work Order Removed From Your Assignment - WOT0000001",
  );
  assert.match(plan.body, /removed from your team's active field assignment/i);
  assert.match(plan.body, /Please do not dispatch or continue work/i);
  assert.match(plan.body, /approved costs were incurred/i);
  assert.match(plan.body, /service@p1pros\.com/);
  assert.doesNotMatch(plan.body, /new contractor|receiving contractor|reassigned to/i);
  assert.doesNotMatch(plan.body, /removed by|initiated by/i);
});

test("assignment removal email keeps the canonical WOT without exposing the reassignment copy", () => {
  const plan = createWorkOrderAssignmentRemovalNotificationPlan({
    recipientEmail: "contractor@example.com",
    transitionType: "duplicated_for_reassignment",
    workOrder: {
      id: "WOT0000001",
      externalWorkOrderId: "WOT0000001",
    },
  });

  assert.equal(
    plan.subject,
    "Field Assignment Updated - WOT0000001",
  );
  assert.match(plan.body, /Work Order: WOT0000001/);
  assert.doesNotMatch(plan.body, /WOT0000001-1/);
  assert.match(plan.body, /created a separate reassignment copy/i);
  assert.match(plan.body, /stop field work/i);
  assert.match(plan.body, /original portal record remains available/i);
  assert.doesNotMatch(plan.body, /removed from your P1 Pros Portal assignment/i);
});

test("rejection email identifies the invoice, work order, and correction reason", () => {
  const plan = createInvoiceReviewNotificationPlan({
    event: "rejected",
    recipients: [
      "Nancy@Example.com",
      "nancy@example.com",
      " invoices@example.com ",
    ],
    invoice: {
      num: "4352",
      workOrderId: "WOT1007298",
      storeNumber: "42522",
      rejectionReason: "Please attach the missing parts receipt.",
    },
  });

  assert.deepEqual(plan.recipients, [
    "nancy@example.com",
    "invoices@example.com",
  ]);
  assert.match(plan.subject, /4352 rejected/);
  assert.match(plan.body, /WOT1007298/);
  assert.match(plan.body, /missing parts receipt/);
  assert.match(plan.body, /edit and resubmit/i);
});

test("retraction email tells the contractor no resubmission is needed", () => {
  const plan = createInvoiceReviewNotificationPlan({
    event: "retraction",
    recipients: ["contractor@example.com"],
    invoice: {
      num: "4352",
      workOrderId: "WOT1007298",
    },
  });

  assert.match(plan.subject, /rejection withdrawn/);
  assert.match(plan.body, /now approved/);
  assert.match(plan.body, /no correction or resubmission is needed/i);
});

test("invoice review email uses the canonical WOT and labels a reassignment copy", () => {
  const plan = createInvoiceReviewNotificationPlan({
    event: "rejected",
    recipients: ["contractor@example.com"],
    invoice: {
      num: "4353",
      workOrderId: "WOT1007298-1",
      externalWorkOrderId: "WOT1007298",
    },
  });

  assert.match(plan.body, /Work Order: WOT1007298/);
  assert.match(plan.body, /P1 portal reassignment reference: WOT1007298-1/);
});

test("payment hold email tells accounting why an invoice is excluded", () => {
  const plan = createInvoicePaymentHoldNotificationPlan({
    event: "placed",
    recipients: ["EmilyB@PHospitality.com", "emilyb@phospitality.com"],
    invoice: {
      num: "6879",
      workOrderId: "WOT1143877",
      contractorName: "Anderson Mechanical",
      total: 155,
    },
    actorName: "Lynnette Price",
    reason: "Possible duplicate — controller review required",
  });

  assert.deepEqual(plan.recipients, ["emilyb@phospitality.com"]);
  assert.match(plan.subject, /Payment hold placed/);
  assert.match(plan.body, /WOT1143877/);
  assert.match(plan.body, /Anderson Mechanical/);
  assert.match(plan.body, /\$155\.00/);
  assert.match(plan.body, /excluded from the payables handoff queue/);
  assert.match(plan.body, /authorized payables handoff owner/);
});

test("payment hold email uses the canonical WOT and labels a reassignment copy", () => {
  const plan = createInvoicePaymentHoldNotificationPlan({
    event: "placed",
    recipients: ["emily@example.com"],
    invoice: {
      num: "6880",
      workOrderId: "WOT1143877-2",
      externalWorkOrderId: "WOT1143877",
    },
    actorName: "Lynnette Price",
    reason: "Controller review required",
  });

  assert.match(plan.body, /Work Order: WOT1143877/);
  assert.match(plan.body, /P1 portal reassignment reference: WOT1143877-2/);
});
