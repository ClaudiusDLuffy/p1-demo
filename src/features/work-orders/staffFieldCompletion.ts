import { z } from "zod";
import { lifecycleRpcContext, lifecycleResultSchema } from "../../lib/workOrderLifecycleContracts";
import { storeLocalDateTimeToIso, timezoneForWorkOrder } from "../../lib/billingRules";
import { supabase } from "../../lib/supabase/client";
import type { Json } from "../../lib/supabase/database.types";

const version = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.iso.datetime({ offset: true });
export const staffCompletionContextSchema = z.object({
  workOrderId: z.string().min(1).max(128), assignmentVersion: version, workflowCycle: version, lifecycleVersion: version,
  status: z.string(), functionalStatus: z.string().nullable(), billingOnly: z.boolean(), isCapital: z.boolean(),
  transferPending: z.boolean(), storeTimezone: z.string().nullable(), storeState: z.string().nullable(),
  openVisit: z.object({ id: z.uuid(), checkInAt: timestamp }).nullable(), latestVisitAt: timestamp.nullable(),
});
export type StaffCompletionContext = z.infer<typeof staffCompletionContextSchema>;
export const staffCompletionReceiptSchema = z.intersection(lifecycleResultSchema, z.object({
  functionalStatus: z.literal("Completed"), staffConfirmed: z.literal(true), actualCompletedAt: timestamp.nullable(),
  invoiceCreated: z.literal(false), billingRecorded: z.literal(false), paymentRecorded: z.literal(false),
}));
export type StaffCompletionReceipt = z.infer<typeof staffCompletionReceiptSchema>;
export type StaffCompletionFunctions = {
  get_staff_field_completion_v1: { Args: { p_work_order_id: string }; Returns: Json };
  confirm_staff_field_completion_v1: { Args: ReturnType<typeof lifecycleRpcContext> & {
    p_expected_visit_id: string | null; p_completed_at: string | null; p_confirmed: boolean; p_note: string;
  }; Returns: Json };
};

/** Guidance only: the staff-only RPC rechecks the locked current record. */
export function canConfirmStaffFieldCompletion(work: {
  status: string; functionalStatus?: string | null; billingOnly?: boolean; assignmentTransferPendingVisit?: boolean;
  visits?: { checkOutAt?: string | null }[];
}) {
  return !work.billingOnly && !work.assignmentTransferPendingVisit
    && ["unassigned", "assigned", "wip", "parts", "completed", "pending_invoice", "pending_approval", "pending_payment", "capital", "pending_capital_completion"].includes(work.status)
    && (work.functionalStatus !== "Completed" || Boolean(work.visits?.some(v => !v.checkOutAt)));
}
const contextEligible = (work: StaffCompletionContext) => canConfirmStaffFieldCompletion({
  ...work, assignmentTransferPendingVisit: work.transferPending, visits: work.openVisit ? [{ checkOutAt: null }] : [],
});
export class StaffCompletionError extends Error {
  constructor(message: string, readonly uncertain = false) { super(message); }
}
const messages: Record<string, string> = {
  STAFF_COMPLETION_INVALID_INPUT: "Confirm that field work is finished. Keep any optional note to one line and 350 characters.",
  STAFF_COMPLETION_NOT_FOUND: "This work order is no longer available. Close the form and refresh.",
  STAFF_COMPLETION_NOT_ELIGIBLE: "This work order cannot use staff field completion. Review its current status and any pending receiving visit.",
  STAFF_COMPLETION_ALREADY_COMPLETE: "Field work is already complete. Review the billing outcome instead.",
  STAFF_COMPLETION_VISIT_CONFLICT: "The visit history needs review before staff completion. No visits were changed.",
  STAFF_COMPLETION_VISIT_CHANGED: "The open visit changed. Close and reopen this form before confirming.",
  STAFF_COMPLETION_CHECKOUT_REQUIRED: "Enter the active visit's actual checkout date and time.",
  STAFF_COMPLETION_FUTURE_TIME: "The actual completion or checkout time cannot be in the future.",
  STAFF_COMPLETION_TIME_ORDER: "The actual completion or checkout cannot be before the latest recorded visit or work start.",
};
export function staffCompletionError(cause: unknown): StaffCompletionError {
  if (cause instanceof StaffCompletionError) return cause;
  if (cause instanceof z.ZodError) return new StaffCompletionError(messages.STAFF_COMPLETION_INVALID_INPUT);
  const parsed = z.object({ code: z.string().optional(), message: z.string().optional() }).safeParse(cause);
  if (parsed.success) {
    if (messages[parsed.data.message || ""]) return new StaffCompletionError(messages[parsed.data.message!]);
    if (parsed.data.code === "42501") return new StaffCompletionError("Only active operational P1 staff can confirm completion for a technician.");
    if (["PT409", "40001", "23505"].includes(parsed.data.code || "")) return new StaffCompletionError("This record changed. Close and reopen the form to review it before trying again.");
    if (parsed.data.code === "PGRST202") return new StaffCompletionError("The staff completion database update is not installed in this environment yet.");
  }
  return new StaffCompletionError("Completion could not be confirmed. Retry this unchanged request; it may already have saved.", true);
}
export async function loadStaffCompletionContext(workOrderId: string, signal?: AbortSignal) {
  const request = supabase().rpc("get_staff_field_completion_v1", { p_work_order_id: workOrderId });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw staffCompletionError(error);
  const result = staffCompletionContextSchema.parse(data);
  if (result.workOrderId !== workOrderId) throw new StaffCompletionError("The completion context did not match this work order.");
  return result;
}
export function staffCompletionFields(context: StaffCompletionContext, fields: { confirmed: boolean; actualTime: string; note: string }, now = Date.now()) {
  if (!contextEligible(context)) throw new StaffCompletionError(messages.STAFF_COMPLETION_NOT_ELIGIBLE);
  if (!fields.confirmed) throw new StaffCompletionError("Confirm that you verified the field work is complete.");
  if (context.openVisit && !fields.actualTime) throw new StaffCompletionError(messages.STAFF_COMPLETION_CHECKOUT_REQUIRED);
  const note = z.string().trim().max(350).regex(/^[^\u0000-\u001f\u007f]*$/u).parse(fields.note);
  let completedAt: string | null = null;
  if (fields.actualTime) {
    try {
      const [date, time] = fields.actualTime.split("T");
      completedAt = storeLocalDateTimeToIso(date, time, timezoneForWorkOrder(context));
    } catch { throw new StaffCompletionError("Enter a valid actual date and time in the store's time zone."); }
    if (Date.parse(completedAt) > now + 300_000) throw new StaffCompletionError(messages.STAFF_COMPLETION_FUTURE_TIME);
    if (context.latestVisitAt && Date.parse(completedAt) < Date.parse(context.latestVisitAt)) throw new StaffCompletionError(messages.STAFF_COMPLETION_TIME_ORDER);
  }
  return { completedAt, note };
}
export function staffCompletionNextStatus(status: string) {
  return ["pending_invoice", "pending_approval", "pending_payment", "capital", "pending_capital_completion"].includes(status) ? status : "completed";
}
type Transport = (name: "confirm_staff_field_completion_v1", args: StaffCompletionFunctions["confirm_staff_field_completion_v1"]["Args"])
  => PromiseLike<{ data: unknown; error: unknown }>;
export function createStaffCompletionAttempt(input: unknown, fields: { confirmed: boolean; actualTime: string; note: string }, operationId = crypto.randomUUID()) {
  const context = staffCompletionContextSchema.parse(input), values = staffCompletionFields(context, fields);
  const args = Object.freeze({ ...lifecycleRpcContext({ workOrderId: context.workOrderId,
    expectedAssignmentVersion: context.assignmentVersion, expectedWorkflowCycle: context.workflowCycle,
    expectedLifecycleVersion: context.lifecycleVersion, operationId }), p_expected_visit_id: context.openVisit?.id ?? null,
    p_completed_at: values.completedAt, p_confirmed: true, p_note: values.note });
  return async (transport: Transport): Promise<StaffCompletionReceipt> => {
    try {
      const { data, error } = await transport("confirm_staff_field_completion_v1", args);
      if (error) throw error;
      const result = staffCompletionReceiptSchema.safeParse(data);
      const timeMatches = result.success && (values.completedAt === null ? result.data.actualCompletedAt === null
        : result.data.actualCompletedAt !== null && Date.parse(result.data.actualCompletedAt) === Date.parse(values.completedAt));
      if (!result.success || result.data.workOrderId !== context.workOrderId || result.data.operationId !== operationId
        || result.data.assignmentVersion !== context.assignmentVersion || result.data.workflowCycle !== context.workflowCycle
        || result.data.lifecycleVersion !== context.lifecycleVersion + 1 || result.data.visitId !== args.p_expected_visit_id
        || result.data.workOrderStatus !== staffCompletionNextStatus(context.status)
        || !timeMatches) {
        throw new StaffCompletionError("The completion response could not be verified. Retry this unchanged request.", true);
      }
      return result.data;
    } catch (cause) { throw staffCompletionError(cause); }
  };
}
export const runStaffCompletionAttempt = (attempt: ReturnType<typeof createStaffCompletionAttempt>) =>
  attempt((name, args) => supabase().rpc(name, args));
