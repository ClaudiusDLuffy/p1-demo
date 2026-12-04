import assert from "node:assert/strict";
import test from "node:test";
import { canConfirmStaffFieldCompletion, createStaffCompletionAttempt, staffCompletionFields, staffCompletionError,
  staffCompletionNextStatus, type StaffCompletionContext } from "./staffFieldCompletion";

const context: StaffCompletionContext = { workOrderId: "SYNTHETIC-FINISHED", assignmentVersion: 1, workflowCycle: 0,
  lifecycleVersion: 3, status: "parts", functionalStatus: "Awaiting Parts", billingOnly: false, isCapital: false,
  transferPending: false, storeTimezone: "America/Chicago", storeState: "TX", openVisit: null, latestVisitAt: null };
const operation = "33333333-3333-4333-8333-333333333333";
const visit = { id: "11111111-1111-4111-8111-111111111111", checkInAt: "2026-08-01T10:00:00Z" };
const fields = { confirmed: true, actualTime: "", note: "" };
const receipt = (c = context) => ({ workOrderId: c.workOrderId, operationId: operation, assignmentVersion: c.assignmentVersion,
  workflowCycle: c.workflowCycle, lifecycleVersion: c.lifecycleVersion + 1, applied: true, reason: "applied",
  activityId: "44444444-4444-4444-8444-444444444444", visitId: c.openVisit?.id ?? null,
  workOrderStatus: staffCompletionNextStatus(c.status), functionalStatus: "Completed", staffConfirmed: true,
  actualCompletedAt: null, invoiceCreated: false, billingRecorded: false, paymentRecorded: false });

for (const status of ["unassigned", "assigned", "wip", "parts", "completed", "pending_invoice", "pending_approval", "pending_payment", "capital", "pending_capital_completion"]) {
  test(`staff completion eligibility and financial-stage preservation: ${status}`, () => {
    assert.equal(canConfirmStaffFieldCompletion({ status, functionalStatus: "Work in Progress" }), true);
    const expected = ["pending_invoice", "pending_approval", "pending_payment", "capital", "pending_capital_completion"].includes(status) ? status : "completed";
    assert.equal(staffCompletionNextStatus(status), expected);
  });
}
test("closed, billing-only, receiving transfer and already completed without open visit are excluded", () => {
  for (const changes of [{ status: "closed" }, { billingOnly: true }, { assignmentTransferPendingVisit: true }, { functionalStatus: "Completed" }]) {
    assert.equal(canConfirmStaffFieldCompletion({ ...context, ...changes }), false);
  }
  assert.equal(canConfirmStaffFieldCompletion({ ...context, functionalStatus: "Completed", visits: [{ checkOutAt: null }] }), true);
});
test("unknown actual completion stays unknown; an explicit staff confirmation is mandatory", () => {
  assert.deepEqual(staffCompletionFields(context, fields), { completedAt: null, note: "" });
  assert.throws(() => staffCompletionFields(context, { ...fields, confirmed: false }), /verified/);
});
test("an open visit requires actual checkout, in store time, after recorded visits", () => {
  const c = { ...context, openVisit: visit, latestVisitAt: visit.checkInAt };
  assert.throws(() => staffCompletionFields(c, fields), /actual checkout/);
  assert.deepEqual(staffCompletionFields(c, { ...fields, actualTime: "2026-08-01T06:00" }), { completedAt: "2026-08-01T11:00:00.000Z", note: "" });
  assert.throws(() => staffCompletionFields(c, { ...fields, actualTime: "2026-08-01T04:00" }), /latest recorded/);
  assert.throws(() => staffCompletionFields(c, { ...fields, actualTime: "2099-08-01T06:00" }), /future/);
  assert.throws(() => staffCompletionFields(c, { ...fields, actualTime: "invalid" }), /valid actual/);
});
test("optional short and long notes have bounded single-line validation", () => {
  assert.equal(staffCompletionFields(context, { ...fields, note: " ok " }).note, "ok");
  assert.equal(staffCompletionFields(context, { ...fields, note: "x".repeat(350) }).note.length, 350);
  for (const note of ["x".repeat(351), "line\nline", "control\u0000"]) assert.throws(() => staffCompletionFields(context, { ...fields, note }));
});
test("dropped replies retry the same frozen operation, context and confirmation without invented time", async () => {
  const input = { ...context }, attempt = createStaffCompletionAttempt(input, fields, operation), calls: unknown[] = [];
  input.lifecycleVersion = 99;
  await assert.rejects(attempt(async (name, args) => { calls.push({ name, args }); return { data: null, error: null }; }), cause => staffCompletionError(cause).uncertain);
  const saved = await attempt(async (name, args) => { calls.push({ name, args }); return { data: receipt(), error: null }; });
  assert.deepEqual(calls[0], calls[1]); assert.equal(saved.actualCompletedAt, null);
});
for (const changed of [{ workOrderId: "OTHER" }, { assignmentVersion: 9 }, { workflowCycle: 9 }, { lifecycleVersion: 8 },
  { operationId: visit.id }, { visitId: visit.id }, { invoiceCreated: true }, { billingRecorded: true }, { paymentRecorded: true },
  { workOrderStatus: "closed" }, { functionalStatus: "Work in Progress" }, { staffConfirmed: false }, { actualCompletedAt: "2026-08-01T11:00:00Z" }]) {
  test(`mismatched or financially mutating receipt is unconfirmed: ${Object.keys(changed)[0]}`, async () => {
    await assert.rejects(createStaffCompletionAttempt(context, fields, operation)(async () => ({ data: { ...receipt(), ...changed }, error: null })), cause => staffCompletionError(cause).uncertain);
  });
}
test("matching replay and equivalent timestamp offset are accepted", async () => {
  const c = { ...context, openVisit: visit, latestVisitAt: visit.checkInAt };
  const saved = await createStaffCompletionAttempt(c, { ...fields, actualTime: "2026-08-01T06:00" }, operation)(async () => ({
    data: { ...receipt(c), applied: false, reason: "already_applied", actualCompletedAt: "2026-08-01T11:00:00+00:00" }, error: null,
  }));
  assert.equal(saved.applied, false);
});
test("safe errors distinguish known rejection, missing migration, and uncertain outcome", () => {
  assert.match(staffCompletionError({ code: "42501" }).message, /operational P1 staff/);
  assert.match(staffCompletionError({ code: "PGRST202" }).message, /not installed/);
  assert.match(staffCompletionError({ code: "22023", message: "STAFF_COMPLETION_CHECKOUT_REQUIRED" }).message, /actual checkout/);
  assert.equal(staffCompletionError({ code: "PT409" }).uncertain, false);
  assert.equal(staffCompletionError({ message: "private-provider-detail" }).message.includes("private-provider-detail"), false);
});
