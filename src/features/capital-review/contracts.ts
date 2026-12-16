import { z } from "zod";
import type { Json } from "../../lib/supabase/database.types";
export { canRecordExternalBilling as canReviewCapital } from "../billing/externalBillingContracts";
const version = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const workId = z.string().min(1).max(128);
const date = z.iso.datetime({ offset: true });
export const reviewText = z.string().trim().max(1000).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/u);
export const requestReason = reviewText.refine(value => value.length >= 5);
export const capitalRequestSchema = z.object({
  id: z.uuid(), workOrderId: workId, contractorId: z.uuid(), contractorName: z.string().nullable(),
  assignmentVersion: version, workflowCycle: version, requestedBy: z.uuid(), requesterName: z.string().max(200),
  reason: requestReason, createdAt: date, state: z.enum(["pending", "approved", "declined"]),
  reviewedBy: z.uuid().nullable(), reviewerName: z.string().max(200).nullable(), reviewNote: reviewText.nullable(),
  reviewedAt: date.nullable(), stale: z.boolean(), canApprove: z.boolean(),
  canRecordExistingCapital: z.boolean().default(false),
}).superRefine((value, context) => {
  const decided = value.reviewedBy !== null && value.reviewerName !== null && value.reviewNote !== null && value.reviewedAt !== null;
  if (value.state === "pending" ? [value.reviewedBy, value.reviewerName, value.reviewNote, value.reviewedAt].some(v => v !== null)
    : !decided || (value.state === "declined" && !requestReason.safeParse(value.reviewNote).success)) {
    context.addIssue({ code: "custom", message: "Incomplete capital review evidence" });
  }
  if (value.canApprove && (value.state !== "pending" || value.stale)) context.addIssue({ code: "custom", message: "Invalid review availability" });
  if (value.canRecordExistingCapital && (value.state !== "pending" || value.stale || value.canApprove)) {
    context.addIssue({ code: "custom", message: "Invalid existing-capital review availability" });
  }
});
export type CapitalRequest = z.infer<typeof capitalRequestSchema>;
export const capitalContextSchema = z.object({
  workOrderId: workId, actorId: z.uuid(), actorKind: z.enum(["staff", "contractor"]),
  assignmentVersion: version, workflowCycle: version, lifecycleVersion: version, workOrderStatus: z.string().min(1),
  canRequest: z.boolean(), requests: z.array(capitalRequestSchema).max(10), blocker: z.string().nullable(),
}).superRefine((value, context) => {
  if (value.requests.some(row => row.workOrderId !== value.workOrderId)
    || (value.canRequest && (value.actorKind !== "contractor" || value.requests.some(row => row.state === "pending" && !row.stale)))) {
    context.addIssue({ code: "custom", message: "Invalid capital request context" });
  }
});
export type CapitalContext = z.infer<typeof capitalContextSchema>;
export const capitalReceiptSchema = z.object({
  action: z.enum(["request", "review"]), operationId: z.uuid(), applied: z.boolean(),
  workOrderId: workId, assignmentVersion: version, workflowCycle: version, lifecycleVersion: version,
  workOrderStatus: z.string().min(1), request: capitalRequestSchema,
  approvalMode: z.literal("existing_capital_preserved").optional(), workOrderChanged: z.literal(false).optional(),
});
export type CapitalReceipt = z.infer<typeof capitalReceiptSchema>;
export const capitalCursorSchema = z.object({ createdAt: date, id: z.uuid() });
export type CapitalCursor = z.infer<typeof capitalCursorSchema>;
export const capitalInboxSchema = z.object({
  items: z.array(capitalRequestSchema.and(z.object({ storeNumber: z.string().nullable(), summary: z.string().max(300).nullable() }))).max(25),
  hasMore: z.boolean(), nextCursor: capitalCursorSchema.nullable(), totalCount: version,
}).superRefine((v, ctx) => {
  if (v.hasMore !== (v.nextCursor !== null) || v.items.some(row => row.state !== "pending")
    || new Set(v.items.map(row => row.id)).size !== v.items.length) ctx.addIssue({ code: "custom", message: "Invalid inbox page" });
});
type Versions = { p_work_order_id: string; p_expected_assignment_version: number; p_expected_workflow_cycle: number; p_expected_lifecycle_version: number };
export type CapitalReviewFunctions = {
  get_capital_review_context_v1: { Args: { p_work_order_id: string; p_request_id?: string }; Returns: Json };
  request_capital_review_v1: { Args: Versions & { p_request_id: string; p_reason: string }; Returns: Json };
  review_capital_request_v1: { Args: Versions & { p_request_id: string; p_operation_id: string; p_decision: string; p_note: string; p_confirmed: boolean }; Returns: Json };
  approve_existing_capital_request_v1: { Args: Versions & { p_request_id: string; p_operation_id: string; p_note: string; p_confirmed: boolean }; Returns: Json };
  get_capital_review_alert_count_v1: { Args: Record<never, never>; Returns: number };
  list_capital_review_inbox_v1: { Args: { p_cursor?: Json; p_limit: number }; Returns: Json };
};
export class CapitalReviewError extends Error {
  constructor(message: string, readonly uncertain = false) { super(message); }
}
export function capitalReviewError(cause: unknown): CapitalReviewError {
  if (cause instanceof CapitalReviewError) return cause;
  if (cause instanceof z.ZodError) return new CapitalReviewError("Enter a reason of 5–1,000 characters. A decline also needs a reason; confirm the decision before saving.");
  const parsed = z.object({ message: z.string().optional(), code: z.string().optional() }).safeParse(cause);
  if (parsed.success) {
    const { code, message } = parsed.data;
    if (code === "PGRST202") return new CapitalReviewError("The capital review database update is not installed in this environment yet.");
    if (code === "42501") return new CapitalReviewError("Your account no longer has permission for this action. Refresh and sign in with the correct account.");
    if (["PT409", "40001", "23505"].includes(code || "")) return new CapitalReviewError(message === "CAPITAL_REVIEW_ALREADY_PENDING"
      ? "A request is already awaiting P1 review. Close and refresh to see it."
      : "This job or request changed. Close this form, refresh, and review its current state before trying again.");
    if (["P0002", "23514", "22023"].includes(code || "")) return new CapitalReviewError("This request is not eligible. Refresh the job and review the current assignment, status and reason.");
  }
  return new CapitalReviewError("The result could not be confirmed. Retry this unchanged request to check it safely; do not submit another request.", true);
}
