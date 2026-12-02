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
