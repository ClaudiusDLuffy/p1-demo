import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createCapitalRequestAttempt, createCapitalReviewAttempt, type CapitalTransport } from "./commands";
import { canReviewCapital, capitalContextSchema, capitalInboxSchema, capitalReviewError, requestReason } from "./contracts";
const actor = "00000000-0000-4000-8000-000000000001", requestId = "00000000-0000-4000-8000-000000000002";
const operation = "00000000-0000-4000-8000-000000000003", staff = "00000000-0000-4000-8000-000000000004";
const reason = "Compressor needs replacement.";
const row = { id: requestId, workOrderId: "SYNTHETIC-CR", contractorId: actor, contractorName: "Synthetic contractor", assignmentVersion: 1,
  workflowCycle: 0, requestedBy: actor, requesterName: "Synthetic contractor", reason, createdAt: "2026-12-03T00:00:00Z", state: "pending" as const,
  reviewedBy: null, reviewerName: null, reviewNote: null, reviewedAt: null, stale: false, canApprove: true };
const context = { workOrderId: "SYNTHETIC-CR", actorId: actor, actorKind: "contractor" as const,
  assignmentVersion: 1, workflowCycle: 0, lifecycleVersion: 5, workOrderStatus: "wip", canRequest: true, requests: [], blocker: null };
const receipt = { action: "request", operationId: requestId, applied: true, workOrderId: context.workOrderId,
  assignmentVersion: 1, workflowCycle: 0, lifecycleVersion: 5, workOrderStatus: "wip", request: row };
const transport = (data: unknown, error: unknown = null) => (async () => ({ data, error })) as CapitalTransport;
test("request validates reason boundaries, controls and role before transport", () => {
  for (const value of ["", "    ", "abcd", "x".repeat(1001), "bad\u0000text", "bad\u000btext"]) assert.equal(requestReason.safeParse(value).success, false);
  for (const value of ["12345", "x".repeat(1000), "café & <script>literal</script>\nSecond line"]) assert.equal(requestReason.safeParse(value).success, true);
  assert.throws(() => createCapitalRequestAttempt({ ...context, actorKind: "staff" }, reason, requestId));
  assert.throws(() => createCapitalRequestAttempt({ ...context, canRequest: false }, reason, requestId));
});
test("request captures immutable payload and retries same ID after ambiguous failure", async () => {
  const input = { ...context }; const attempt = createCapitalRequestAttempt(input, `  ${reason}  `, requestId);
  input.lifecycleVersion = 99; const args: unknown[] = [];
  const failed: CapitalTransport = async (_name, values) => { args.push(values); return { data: null, error: new TypeError("synthetic network loss") }; };
  await assert.rejects(attempt(failed), e => capitalReviewError(e).uncertain);
  const saved = await attempt(async (_name, values) => { args.push(values); return { data: receipt, error: null }; });
  assert.equal(saved.request.id, requestId); assert.deepEqual(args[0], args[1]); assert.equal(Object.isFrozen(args[0]), true);
});
for (const [label, patch] of Object.entries({ operation: { operationId: operation }, parent: { workOrderId: "OTHER" },
  assignment: { assignmentVersion: 2 }, cycle: { workflowCycle: 1 }, version: { lifecycleVersion: 4 },
  state: { workOrderStatus: "capital" }, author: { request: { ...row, requestedBy: staff } },
  reason: { request: { ...row, reason: "Changed reason" } }, identity: { request: { ...row, id: operation } } })) {
  test(`request refuses mismatched ${label} receipt as uncertain`, async () => {
    await assert.rejects(createCapitalRequestAttempt(context, reason, requestId)(transport({ ...receipt, ...patch })), e => capitalReviewError(e).uncertain);
  });
}
const staffContext = { ...context, actorId: staff, actorKind: "staff", canRequest: false, requests: [row] };
const approvedRow = { ...row, state: "approved", canApprove: false, reviewedBy: staff, reviewerName: "Synthetic staff", reviewNote: "", reviewedAt: "2026-12-03T01:00:00Z" };
const approved = { ...receipt, action: "review", operationId: operation, lifecycleVersion: 6, workOrderStatus: "capital", request: approvedRow };
test("staff approval verifies exact decision and the existing single lifecycle increment", async () => {
  const attempt = createCapitalReviewAttempt(staffContext, requestId, "approved", "", true, operation);
  assert.equal((await attempt(transport(approved))).request.state, "approved");
  assert.equal((await attempt(transport({ ...approved, applied: false }))).applied, false);
  for (const patch of [{ lifecycleVersion: 5 }, { lifecycleVersion: 7 }, { workOrderStatus: "wip" }, { operationId: requestId },
    { request: { ...approvedRow, reviewedBy: actor } }, { request: { ...approvedRow, reviewNote: "Forged" } }]) {
    await assert.rejects(attempt(transport({ ...approved, ...patch })), e => capitalReviewError(e).uncertain);
  }
});
test("decline needs explanation and confirmation, preserves lifecycle and supports stale assignment review", async () => {
  assert.throws(() => createCapitalReviewAttempt(staffContext, requestId, "declined", "", true, operation));
  assert.throws(() => createCapitalReviewAttempt(staffContext, requestId, "approved", "", false, operation));
  const stale = { ...staffContext, requests: [{ ...row, stale: true, canApprove: false }] };
  assert.throws(() => createCapitalReviewAttempt(stale, requestId, "approved", "", true, operation));
  const attempt = createCapitalReviewAttempt(stale, requestId, "declined", "Repair first", true, operation);
  const declined = { ...receipt, action: "review", operationId: operation, request: { ...approvedRow, state: "declined", reviewNote: "Repair first", stale: true } };
  assert.equal((await attempt(transport(declined))).workOrderStatus, "wip");
  await assert.rejects(attempt(transport({ ...declined, lifecycleVersion: 6 })), e => capitalReviewError(e).uncertain);
});
test("private role policies and output schemas fail closed", () => {
  for (const role of ["manager", "dispatcher", "back_office"]) {
    assert.equal(canReviewCapital({ role, active: true }), true);
    assert.equal(canReviewCapital({ role, active: false }), false);
    assert.equal(canReviewCapital({ role, active: true, staffPermissions: ["invoice_controller"] }), false);
  }
  for (const role of ["contractor", "va_coordinator", "owner", "accounting"]) assert.equal(canReviewCapital({ role, active: true }), false);
  assert.equal(capitalContextSchema.safeParse({ ...context, requests: [{ ...row, workOrderId: "FOREIGN" }] }).success, false);
  assert.equal(capitalInboxSchema.safeParse({ items: [], hasMore: true, nextCursor: null, totalCount: 0 }).success, false);
  for (const code of ["42501", "22023", "23514", "PT409", "PGRST202"]) assert.equal(capitalReviewError({ code, message: "PRIVATE PROVIDER DETAIL" }).uncertain, false);
  assert.equal(capitalReviewError({ message: "PRIVATE PROVIDER DETAIL" }).message.includes("PRIVATE"), false);
});
test("SQL and UI keep contractor requests separate from direct reclassification and external alerts", () => {
  const sql = readFileSync("supabase/migrations/0189_contractor_capital_review_requests.sql", "utf8");
  const request = sql.slice(sql.indexOf("create function public.request_capital_review_v1"), sql.indexOf("create function public.review_capital_request_v1"));
  assert.doesNotMatch(request, /update public.work_orders|insert into public.activities|flag_work_order_capital_v1/);
  assert.match(sql, /perform public.flag_work_order_capital_v1/);
  assert.match(sql, /capital_review_one_pending_assignment/);
  assert.match(sql, /r.result\|\|jsonb_build_object\('applied',false,'request'/);
  assert.doesNotMatch(sql, /http_post|net.http|notification_outbox|send_email|twilio|storage.objects/);
});

const existingContext = { ...staffContext, lifecycleVersion: 7, workOrderStatus: "pending_capital_completion",
  requests: [{ ...row, canApprove: false, canRecordExistingCapital: true }] };
const existingApproved = { ...approved, lifecycleVersion: 7, workOrderStatus: existingContext.workOrderStatus,
  approvalMode: "existing_capital_preserved", workOrderChanged: false };
test("existing-capital approval uses its decision-only endpoint and preserves exact parent status/version", async () => {
  const calls: { name: string; args: unknown }[] = [];
  const attempt = createCapitalReviewAttempt(existingContext, requestId, "approved", "", true, operation);
  const result = await attempt(async (name, args) => { calls.push({ name, args }); return { data: existingApproved, error: null }; });
  assert.equal(calls[0].name, "approve_existing_capital_request_v1");
  assert.equal("p_decision" in (calls[0].args as object), false);
  assert.equal(Object.isFrozen(calls[0].args), true);
  assert.equal(result.lifecycleVersion, 7); assert.equal(result.workOrderStatus, "pending_capital_completion");
  assert.equal(result.request.canRecordExistingCapital, false);
  assert.equal((await attempt(transport({ ...existingApproved, applied: false }))).applied, false);
});
for (const [name, patch] of Object.entries({
  increment: { lifecycleVersion: 8 }, regression: { workOrderStatus: "capital" },
  missingMode: { approvalMode: undefined }, parentMutation: { workOrderChanged: true }, missingPreservation: { workOrderChanged: undefined },
  operation: { operationId: requestId }, reviewer: { request: { ...approvedRow, reviewedBy: actor } },
  evidence: { request: { ...approvedRow, reviewedAt: null } }, origin: { request: { ...approvedRow, requestedBy: staff } },
})) test(`existing-capital receipt refuses ${name}`, async () => {
  await assert.rejects(createCapitalReviewAttempt(existingContext, requestId, "approved", "", true, operation)(
    transport({ ...existingApproved, ...patch })), e => capitalReviewError(e).uncertain);
});
test("existing-capital uncertain retry retains the exact operation, endpoint and immutable payload", async () => {
  const input = structuredClone(existingContext), attempt = createCapitalReviewAttempt(input, requestId, "approved", "Verified existing capital", true, operation);
  const calls: unknown[] = [];
  await assert.rejects(attempt(async (name, args) => { calls.push({ name, args }); throw new TypeError("Synthetic response lost"); }));
  input.lifecycleVersion = 99; input.workOrderStatus = "assigned";
  const result = await attempt(async (name, args) => { calls.push({ name, args }); return {
    data: { ...existingApproved, request: { ...approvedRow, reviewNote: "Verified existing capital" } }, error: null }; });
  assert.deepEqual(calls[0], calls[1]); assert.equal(result.workOrderStatus, "pending_capital_completion");
});
test("new capability is backward compatible but never overrides stale, decided or conflicting availability", () => {
  assert.equal(capitalContextSchema.parse(staffContext).requests[0].canRecordExistingCapital, false);
  for (const patch of [{ stale: true }, { canApprove: true }, { state: "approved" }]) {
    assert.equal(capitalContextSchema.safeParse({ ...existingContext, requests: [{ ...existingContext.requests[0], ...patch }] }).success, false);
  }
  assert.throws(() => createCapitalReviewAttempt({ ...existingContext, requests: [{ ...row, canApprove: false }] }, requestId, "approved", "", true, operation));
  assert.throws(() => createCapitalReviewAttempt(existingContext, requestId, "approved", "", false, operation));
});
test("normal flagging and decline cannot accept a decision-only preservation receipt", async () => {
  await assert.rejects(createCapitalReviewAttempt(staffContext, requestId, "approved", "", true, operation)(transport({
    ...approved, approvalMode: "existing_capital_preserved", workOrderChanged: false })), e => capitalReviewError(e).uncertain);
  const declined = { ...existingApproved, request: { ...approvedRow, state: "declined", reviewNote: "Continue repair" } };
  await assert.rejects(createCapitalReviewAttempt(existingContext, requestId, "declined", "Continue repair", true, operation)(transport(declined)), e => capitalReviewError(e).uncertain);
});
test("decision-only SQL writes only the guarded request, with no data backfill or parent mutation", () => {
  const sql = readFileSync("supabase/migrations/0193_record_existing_capital_request_approval.sql", "utf8");
  const command = sql.slice(sql.indexOf("create function public.approve_existing_capital_request_v1"));
  assert.match(command, /require_external_billing_actor\(\)/);
  assert.match(command, /reviewed_at=clock_timestamp\(\)/);
  assert.match(command, /review_operation_id is distinct from p_operation_id/);
  assert.match(command, /r\.reviewed_by is distinct from a\.id/);
  assert.match(command, /'approvalMode','existing_capital_preserved','workOrderChanged',false/);
  assert.doesNotMatch(command, /update public\.work_orders|update public\.invoices|update public\.work_order_visits|insert into public\.activities|perform public\.flag_work_order_capital/);
  assert.match(sql, /'canRecordExistingCapital'/);
});
