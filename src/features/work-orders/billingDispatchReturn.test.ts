import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { billingDispatchContextSchema, billingDispatchFieldsSchema, billingDispatchReturnError,
  createBillingDispatchReturnAttempt } from "./billingDispatchReturn";

const operationId = "10000000-0000-4000-8000-000000000001";
const activityId = "20000000-0000-4000-8000-000000000002";
const work = { workOrderId: "SYNTHETIC-BILLING-ONLY", assignmentVersion: 0, workflowCycle: 0, lifecycleVersion: 2, blocker: null };
const fields = { confirmed: true, note: "" };
const receipt = { applied: true, reason: "applied", workOrderId: work.workOrderId, operationId,
  assignmentVersion: 0, workflowCycle: 0, lifecycleVersion: 3, activityId, visitId: null,
  workOrderStatus: "unassigned", functionalStatus: "New", billingOnly: false, contractorId: null,
  contractorDispatched: false, invoiceCreated: false, billingRecorded: false, parts: [] };

test("return requires explicit confirmation, bounded optional details and authoritative context", () => {
  assert.ok(billingDispatchFieldsSchema.safeParse(fields).success);
  for (const input of [{ ...fields, confirmed: false }, { ...fields, note: "x".repeat(351) },
    { ...fields, note: "line\nline" }, { ...fields, other: true }]) {
    assert.equal(billingDispatchFieldsSchema.safeParse(input).success, false);
  }
  for (const blocker of ["BILLING_RETURN_NOT_ELIGIBLE", "BILLING_RETURN_FIELD_HISTORY", "BILLING_RETURN_FINANCIAL_HISTORY", "BILLING_RETURN_PENDING_UPDATES"]) {
    assert.throws(() => createBillingDispatchReturnAttempt({ ...work, blocker }, fields));
  }
  assert.equal(billingDispatchContextSchema.safeParse({ ...work, lifecycleVersion: -1 }).success, false);
});

test("unchanged retry retains operation, work identity, versions and notes", async () => {
  const mutable = { ...work }, input = { ...fields, note: "  Synthetic verified correction  " };
  const attempt = createBillingDispatchReturnAttempt(mutable, input, operationId);
  const calls: unknown[] = [];
  await assert.rejects(attempt(async (name, args) => { calls.push({ name, args }); throw new Error("synthetic lost response"); }), /Retry this unchanged request/);
  mutable.lifecycleVersion++; input.note = "changed after send";
  const result = await attempt(async (name, args) => { calls.push({ name, args }); return { data: { ...receipt, applied: false, reason: "already_applied" }, error: null }; });
  assert.deepEqual(calls[0], calls[1]); assert.equal(result.applied, false);
  assert.deepEqual(calls[0], { name: "return_billing_only_to_dispatch_v1", args: {
    p_work_order_id: work.workOrderId, p_expected_assignment_version: 0, p_expected_workflow_cycle: 0,
    p_expected_lifecycle_version: 2, p_operation_id: operationId, p_confirmed: true, p_note: "Synthetic verified correction",
  } });
});

for (const patch of [{ operationId: activityId }, { workOrderId: "OTHER" }, { assignmentVersion: 1 }, { workflowCycle: 1 },
  { lifecycleVersion: 2 }, { lifecycleVersion: 4 }, { workOrderStatus: "closed" }, { functionalStatus: "Completed" },
  { billingOnly: true }, { contractorId: activityId }, { contractorDispatched: true }, { invoiceCreated: true },
  { billingRecorded: true }, { visitId: activityId }, { parts: [{ id: activityId }] }]) {
  test(`mismatched receipt is uncertain, never success: ${JSON.stringify(patch)}`, async () => {
    const attempt = createBillingDispatchReturnAttempt(work, fields, operationId);
    await assert.rejects(attempt(async () => ({ data: { ...receipt, ...patch }, error: null })), error => billingDispatchReturnError(error).uncertain);
  });
}

test("known errors are safe actionable failures; provider internals never appear", () => {
  for (const code of ["42501", "PGRST202", "P0002", "PT409", "40001", "23505", "22023"]) {
    const error = billingDispatchReturnError({ code, message: "SYNTHETIC-PRIVATE-PROVIDER-DETAIL" });
    assert.equal(error.uncertain, false); assert.equal(error.message.includes("PRIVATE-PROVIDER"), false);
  }
  assert.equal(billingDispatchReturnError({ message: "BILLING_RETURN_FINANCIAL_HISTORY" }).uncertain, false);
  assert.equal(billingDispatchReturnError({ message: "__proto__" }).uncertain, true);
  assert.equal(billingDispatchReturnError(new Error("SYNTHETIC-PRIVATE-PROVIDER-DETAIL")).message.includes("PRIVATE-PROVIDER"), false);
});

test("recovery integration leaves normal assignment and prior reopen rules intact", () => {
  const detail = readFileSync("src/features/work-orders/WorkOrderDetail.tsx", "utf8");
  assert.match(detail, /isManager && !invoiceController && <BillingOnlyDispatchRecovery/);
  assert.match(detail, /canAssignCurrentWorkOrder && <DirectorySelect/);
  const sql = readFileSync("supabase/migrations/0194_return_unbilled_billing_only_to_dispatch.sql", "utf8");
  assert.doesNotMatch(sql, /create or replace function public\.begin_work_order_lifecycle_command/);
  assert.doesNotMatch(sql, /update public\.invoices|delete from public\.(invoices|activities|work_orders)|http|storage\./i);
  assert.match(sql, /set status='unassigned',functional_status='New',billing_only=false/);
});
