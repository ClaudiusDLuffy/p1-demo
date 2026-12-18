import { z } from "zod";
import { lifecycleResultSchema, lifecycleRpcContext } from "../../lib/workOrderLifecycleContracts";
import { lifecycleContextFor } from "../../lib/workOrderLifecycleCommands";
import { supabase } from "../../lib/supabase/client";
import type { Json } from "../../lib/supabase/database.types";

const messages = {
  BILLING_RETURN_NOT_ELIGIBLE: "Only an open, untouched billing-only order can return to dispatch. Closed or capital jobs must use their existing workflow.",
  BILLING_RETURN_FIELD_HISTORY: "This work order has assignment, technician, visit or parts history. Review that history before changing its workflow.",
  BILLING_RETURN_FINANCIAL_HISTORY: "This work order has invoice or billing history, including deleted records. Review billing first; this action cannot undo or erase it.",
  BILLING_RETURN_PENDING_UPDATES: "Resolve pending 7-Eleven updates and contractor attention items before returning to dispatch.",
} as const;
const blockerSchema = z.enum(Object.keys(messages) as [keyof typeof messages, ...(keyof typeof messages)[]]);
const version = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const billingDispatchContextSchema = z.object({
  workOrderId: z.string().min(1).max(128), assignmentVersion: version,
  workflowCycle: version, lifecycleVersion: version, blocker: blockerSchema.nullable(),
});
export type BillingDispatchContext = z.infer<typeof billingDispatchContextSchema>;
export const billingDispatchFieldsSchema = z.object({
  confirmed: z.literal(true),
  note: z.string().trim().max(350).refine(value => !/[\u0000-\u001f\u007f]/u.test(value)),
}).strict();
export const billingDispatchReceiptSchema = z.intersection(lifecycleResultSchema, z.object({
  workOrderStatus: z.literal("unassigned"), functionalStatus: z.literal("New"),
  billingOnly: z.literal(false), contractorId: z.null(), contractorDispatched: z.literal(false),
  invoiceCreated: z.literal(false), billingRecorded: z.literal(false),
})).refine(result => result.visitId === null);
export type BillingDispatchReceipt = z.infer<typeof billingDispatchReceiptSchema>;
export type BillingDispatchReturnFunctions = {
  get_billing_dispatch_return_v1: { Args: { p_work_order_id: string }; Returns: Json };
  return_billing_only_to_dispatch_v1: { Args: ReturnType<typeof lifecycleRpcContext> & {
    p_confirmed: boolean; p_note: string;
  }; Returns: Json };
};
type Transport = (name: "return_billing_only_to_dispatch_v1",
  args: BillingDispatchReturnFunctions["return_billing_only_to_dispatch_v1"]["Args"])
  => PromiseLike<{ data: unknown; error: unknown }>;

export class BillingDispatchReturnError extends Error {
  constructor(message: string, readonly uncertain = false) { super(message); }
}
export const billingDispatchBlockerMessage = (blocker: BillingDispatchContext["blocker"]) => blocker ? messages[blocker] : null;
export function billingDispatchReturnError(cause: unknown): BillingDispatchReturnError {
  if (cause instanceof BillingDispatchReturnError) return cause;
  if (cause instanceof z.ZodError) return new BillingDispatchReturnError("Confirm that this was sent to billing by mistake. Keep additional details to 350 characters without control characters.");
  const provider = z.object({ message: z.string().optional(), code: z.string().optional() }).safeParse(cause);
  if (provider.success) {
    const message = provider.data.message as keyof typeof messages;
    if (Object.hasOwn(messages, message)) return new BillingDispatchReturnError(messages[message]);
    switch (provider.data.code) {
      case "42501": return new BillingDispatchReturnError("Only active operational P1 staff can return billing-only work to dispatch.");
      case "PGRST202": return new BillingDispatchReturnError("The Return to dispatch database update is not installed in this environment yet.");
      case "P0002": return new BillingDispatchReturnError("This work order is no longer available. Close the form and refresh.");
      case "PT409": case "40001": case "23505":
        return new BillingDispatchReturnError("This work order or request changed. Close the form, refresh, and review it before trying again.");
      case "22023": return new BillingDispatchReturnError("Confirm the correction and review the additional details before trying again.");
    }
  }
  return new BillingDispatchReturnError("The result could not be confirmed. Retry this unchanged request; it may already have saved. Do not create another work order.", true);
}
export async function loadBillingDispatchContext(workOrderId: string, signal?: AbortSignal) {
  const request = supabase().rpc("get_billing_dispatch_return_v1", { p_work_order_id: workOrderId });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw billingDispatchReturnError(error);
  const parsed = billingDispatchContextSchema.safeParse(data);
  if (!parsed.success || parsed.data.workOrderId !== workOrderId) {
    throw new BillingDispatchReturnError("The work-order check could not be verified. Retry the check before continuing.");
  }
  return parsed.data;
}
export function createBillingDispatchReturnAttempt(current: unknown, input: unknown, operationId = crypto.randomUUID()) {
  const work = billingDispatchContextSchema.parse(current);
  if (work.blocker) throw new BillingDispatchReturnError(messages[work.blocker]);
  const context = lifecycleContextFor({ id: work.workOrderId, contractorAssignmentVersion: work.assignmentVersion,
    workflowCycle: work.workflowCycle, lifecycleVersion: work.lifecycleVersion }, operationId);
  const fields = billingDispatchFieldsSchema.parse(input);
  const args = Object.freeze({ ...lifecycleRpcContext(context), p_confirmed: fields.confirmed, p_note: fields.note });
  return async (transport: Transport): Promise<BillingDispatchReceipt> => {
    try {
      const { data, error } = await transport("return_billing_only_to_dispatch_v1", args);
      if (error) throw error;
      const parsed = billingDispatchReceiptSchema.safeParse(data);
      if (!parsed.success || parsed.data.workOrderId !== context.workOrderId
        || parsed.data.operationId !== context.operationId
        || parsed.data.assignmentVersion !== context.expectedAssignmentVersion
        || parsed.data.workflowCycle !== context.expectedWorkflowCycle
        || parsed.data.lifecycleVersion !== context.expectedLifecycleVersion + 1
        || parsed.data.parts.length !== 0) throw new BillingDispatchReturnError("The save response could not be verified. Retry this unchanged request.", true);
      return parsed.data;
    } catch (cause) { throw billingDispatchReturnError(cause); }
  };
}
export const runBillingDispatchReturnAttempt = (attempt: ReturnType<typeof createBillingDispatchReturnAttempt>) =>
  attempt((name, args) => supabase().rpc(name, args));
