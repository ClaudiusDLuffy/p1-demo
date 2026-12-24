import { z } from "zod";
import { AppError } from "../../lib/errors/AppError";
import {
  APPROVAL_PAGE_SIZE, APPROVAL_EVENT_PAGE_SIZE, MAX_APPROVAL_EVENT_ROWS, MAX_APPROVAL_INVOICES,
  approvalInvoiceId, approvalTimestamp, approvalTimeKey, type ApprovalRecord,
} from "./contracts";

type Envelope = { data: unknown; error: unknown };
export type ApprovalReadPorts = {
  session: () => Promise<{ userId: string | null }>;
  staff: (signal: AbortSignal) => PromiseLike<Envelope>;
  invoices: (ids: string[], signal: AbortSignal) => PromiseLike<Envelope>;
  batch: (id: string, signal: AbortSignal) => PromiseLike<Envelope>;
  members: (batchId: string, ids: string[], signal: AbortSignal) => PromiseLike<Envelope>;
  events: (input: { invoiceIds: string[]; workOrderIds: string[]; before: string | null; offset: number }, signal: AbortSignal) => PromiseLike<Envelope>;
};
const staffRole = z.enum(["manager", "dispatcher", "back_office"]);
const invoiceSchema = z.object({ id: approvalInvoiceId, work_order_id: z.string().min(1).max(128).nullable(),
  invoice_type: z.literal("contractor"), state: z.string(), deleted_at: z.null() });
const batchSchema = z.object({ id: approvalInvoiceId, created_at: approvalTimestamp });
const memberSchema = z.object({ batch_id: approvalInvoiceId, invoice_id: approvalInvoiceId });
const eventSchema = z.object({ id: approvalInvoiceId, work_order_id: z.string().min(1).max(128),
  event_key: z.enum(["invoice_approved", "invoice_rejection_retracted"]),
  event_data: z.object({ invoiceId: approvalInvoiceId }), created_at: approvalTimestamp,
  author_name: z.string().max(500), entered_by_role: staffRole, deleted_at: z.null() });

async function rows<T>(request: PromiseLike<Envelope>, schema: z.ZodType<T>, maximum: number, signal: AbortSignal): Promise<T[]> {
  signal.throwIfAborted();
  const result = await request;
  signal.throwIfAborted();
  if (result.error) throw new AppError("PROVIDER_UNAVAILABLE");
  const parsed = z.array(schema).max(maximum).safeParse(result.data);
  if (!parsed.success) throw new AppError("INTERNAL_ERROR");
  return parsed.data;
}

/** Supplemental, read-only staff metadata. Every port uses the signed-in
 * browser's RLS client. No service credential, invoice mutation or backfill. */
export async function readInvoiceApprovals(
  ports: ApprovalReadPorts, actorId: string, requestedIds: readonly string[], signal: AbortSignal, batchId?: string,
): Promise<ApprovalRecord[]> {
  const parsedIds = z.array(approvalInvoiceId).max(MAX_APPROVAL_INVOICES).safeParse(requestedIds);
  const actor = approvalInvoiceId.safeParse(actorId);
  const batch = batchId === undefined ? null : approvalInvoiceId.safeParse(batchId);
  if (!parsedIds.success || !actor.success || (batch && !batch.success)
    || new Set(parsedIds.data).size !== parsedIds.data.length) throw new AppError("INVALID_REQUEST");
  if (!parsedIds.data.length) return [];
  signal.throwIfAborted();
  const session = z.object({ userId: approvalInvoiceId.nullable() }).safeParse(await ports.session());
  signal.throwIfAborted();
  if (!session.success || session.data.userId !== actor.data) throw new AppError("AUTH_REQUIRED");
  const requireStaff = async () => {
    signal.throwIfAborted();
    const staff = await ports.staff(signal);
    signal.throwIfAborted();
    if (staff.error) throw new AppError("PROVIDER_UNAVAILABLE");
    // Existing is_staff() checks auth.uid(), active status and role in SQL.
    if (staff.data !== true) throw new AppError("FORBIDDEN");
  };
  await requireStaff();

  let before: string | null = null;
  const canonicalBatchId = batch?.success ? batch.data : null;
  if (canonicalBatchId) {
    const batches = await rows(ports.batch(canonicalBatchId, signal), batchSchema, 1, signal);
    if (batches.length !== 1 || batches[0].id !== canonicalBatchId) throw new AppError("NOT_FOUND");
    before = batches[0].created_at;
  }

  const result = new Map<string, ApprovalRecord>(parsedIds.data.map(invoiceId => [invoiceId,
    { invoiceId, status: "unavailable", approvedAt: null, approvedBy: null }]));
  let eventCount = 0;
  for (let start = 0; start < parsedIds.data.length; start += APPROVAL_PAGE_SIZE) {
    signal.throwIfAborted();
    const ids = parsedIds.data.slice(start, start + APPROVAL_PAGE_SIZE);
    if (canonicalBatchId) {
      const members = await rows(ports.members(canonicalBatchId, ids, signal), memberSchema, ids.length, signal);
      if (members.length !== ids.length || new Set(members.map(row => row.invoice_id)).size !== ids.length
        || members.some(row => row.batch_id !== canonicalBatchId || !ids.includes(row.invoice_id))) throw new AppError("NOT_FOUND");
    }
    const parents = await rows(ports.invoices(ids, signal), invoiceSchema, ids.length, signal);
    if (new Set(parents.map(row => row.id)).size !== parents.length || parents.some(row => !ids.includes(row.id))) throw new AppError("INTERNAL_ERROR");
    const visible = new Map(parents.filter(row => row.work_order_id && (before || ["approved", "paid"].includes(row.state)))
      .map(row => [row.id, row.work_order_id!]));
    if (!visible.size) continue;
    for (const invoiceId of visible.keys()) result.set(invoiceId, { invoiceId, status: "not_recorded", approvedAt: null, approvedBy: null });

    const seen = new Set<string>();
    let previous: string | null = null;
    for (let offset = 0; ; offset += APPROVAL_EVENT_PAGE_SIZE) {
      if (eventCount >= MAX_APPROVAL_EVENT_ROWS) throw new AppError("PAYLOAD_TOO_LARGE");
      const events = await rows(ports.events({ invoiceIds: [...visible.keys()], workOrderIds: [...new Set(visible.values())], before, offset }, signal),
        eventSchema, APPROVAL_EVENT_PAGE_SIZE, signal);
      eventCount += events.length;
      if (eventCount > MAX_APPROVAL_EVENT_ROWS) throw new AppError("PAYLOAD_TOO_LARGE");
      for (const event of events) {
        const time = approvalTimeKey(event.created_at);
        const ordering = `${time}:${event.id}`;
        if (seen.has(event.id) || (previous !== null && ordering > previous)
          || visible.get(event.event_data.invoiceId) !== event.work_order_id
          || (before && time > approvalTimeKey(before))) throw new AppError("INTERNAL_ERROR");
        seen.add(event.id); previous = ordering;
        const current = result.get(event.event_data.invoiceId)!;
        if (current.status !== "recorded") result.set(current.invoiceId, {
          invoiceId: current.invoiceId, status: "recorded", approvedAt: event.created_at,
          approvedBy: event.author_name.trim() || null,
        });
      }
      if (events.length < APPROVAL_EVENT_PAGE_SIZE || [...visible.keys()].every(id => result.get(id)?.status === "recorded")) break;
    }
  }
  signal.throwIfAborted();
  await requireStaff();
  return parsedIds.data.map(id => result.get(id)!);
}
