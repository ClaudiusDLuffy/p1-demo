import { z } from "zod";
import { capitalContextSchema, capitalReceiptSchema, capitalReviewError, CapitalReviewError, requestReason, reviewText,
  type CapitalReviewFunctions, type CapitalReceipt } from "./contracts";
type CommandName = "request_capital_review_v1" | "review_capital_request_v1" | "approve_existing_capital_request_v1";
export type CapitalTransport = <N extends CommandName>(name: N, args: CapitalReviewFunctions[N]["Args"])
  => PromiseLike<{ data: unknown; error: unknown }>;
export type CapitalAttempt = (transport: CapitalTransport) => Promise<CapitalReceipt>;
export function createCapitalRequestAttempt(context: unknown, reason: unknown, requestId = crypto.randomUUID()): CapitalAttempt {
  const c = capitalContextSchema.parse(context); const text = requestReason.parse(reason); z.uuid().parse(requestId);
  if (c.actorKind !== "contractor" || !c.canRequest) throw new CapitalReviewError("A request cannot be submitted for this job. Refresh its current status.");
  const args = Object.freeze({ p_work_order_id: c.workOrderId, p_expected_assignment_version: c.assignmentVersion,
    p_expected_workflow_cycle: c.workflowCycle, p_expected_lifecycle_version: c.lifecycleVersion, p_request_id: requestId, p_reason: text });
  return async transport => {
    try {
      const { data, error } = await transport("request_capital_review_v1", args); if (error) throw error;
      const r = capitalReceiptSchema.safeParse(data);
      if (!r.success || r.data.action !== "request" || r.data.operationId !== requestId || r.data.workOrderId !== c.workOrderId
        || r.data.assignmentVersion !== c.assignmentVersion || r.data.workflowCycle !== c.workflowCycle || r.data.lifecycleVersion < c.lifecycleVersion
        || r.data.request.id !== requestId || r.data.request.workOrderId !== c.workOrderId || r.data.request.requestedBy !== c.actorId
        || r.data.request.reason !== text || r.data.request.assignmentVersion !== c.assignmentVersion || r.data.request.workflowCycle !== c.workflowCycle
        || (r.data.applied && (r.data.request.state !== "pending" || r.data.lifecycleVersion !== c.lifecycleVersion || r.data.workOrderStatus !== c.workOrderStatus))) {
        throw new CapitalReviewError("The request response could not be verified. Retry this unchanged request.", true);
      }
      return r.data;
    } catch (cause) { throw capitalReviewError(cause); }
  };
}
export function createCapitalReviewAttempt(context: unknown, requestId: string, decision: "approved" | "declined", note: unknown,
  confirmed: boolean, operationId = crypto.randomUUID()): CapitalAttempt {
  const c = capitalContextSchema.parse(context); z.uuid().parse(requestId); z.uuid().parse(operationId);
  z.enum(["approved", "declined"]).parse(decision);
  const text = (decision === "declined" ? requestReason : reviewText).parse(note); z.literal(true).parse(confirmed);
  const request = c.requests.find(row => row.id === requestId);
  if (c.actorKind !== "staff" || !request || request.state !== "pending"
    || (decision === "approved" && !request.canApprove && !request.canRecordExistingCapital)) {
    throw new CapitalReviewError("This request cannot be reviewed with this decision. Refresh its current status.");
  }
  const preservesCapital = decision === "approved" && request.canRecordExistingCapital;
  const common = Object.freeze({ p_work_order_id: c.workOrderId, p_expected_assignment_version: c.assignmentVersion,
    p_expected_workflow_cycle: c.workflowCycle, p_expected_lifecycle_version: c.lifecycleVersion, p_request_id: requestId,
    p_operation_id: operationId, p_note: text, p_confirmed: true });
  const args = Object.freeze({ ...common, p_decision: decision });
  return async transport => {
    try {
      const { data, error } = preservesCapital
        ? await transport("approve_existing_capital_request_v1", common)
        : await transport("review_capital_request_v1", args);
      if (error) throw error;
      const r = capitalReceiptSchema.safeParse(data);
      if (!r.success || r.data.action !== "review" || r.data.operationId !== operationId || r.data.workOrderId !== c.workOrderId
        || r.data.assignmentVersion !== c.assignmentVersion || r.data.workflowCycle !== c.workflowCycle || r.data.request.id !== requestId
        || r.data.request.workOrderId !== c.workOrderId || r.data.request.state !== decision || r.data.request.reviewedBy !== c.actorId
        || r.data.request.reviewNote !== text || r.data.request.requestedBy !== request.requestedBy || r.data.request.reason !== request.reason
        || r.data.request.contractorId !== request.contractorId || r.data.request.assignmentVersion !== request.assignmentVersion
        || r.data.request.workflowCycle !== request.workflowCycle || r.data.request.createdAt !== request.createdAt
        || (preservesCapital
          ? r.data.approvalMode !== "existing_capital_preserved" || r.data.workOrderChanged !== false
            || r.data.lifecycleVersion !== c.lifecycleVersion || r.data.workOrderStatus !== c.workOrderStatus
          : r.data.approvalMode !== undefined || r.data.workOrderChanged !== undefined
            || (decision === "approved" ? r.data.lifecycleVersion !== c.lifecycleVersion + 1 || r.data.workOrderStatus !== "capital"
              : r.data.lifecycleVersion !== c.lifecycleVersion || r.data.workOrderStatus !== c.workOrderStatus))) {
        throw new CapitalReviewError("The review response could not be verified. Retry this unchanged decision.", true);
      }
      return r.data;
    } catch (cause) { throw capitalReviewError(cause); }
  };
}
