import { z } from "zod";
import { AppError } from "../../lib/errors/AppError";

export const APPROVAL_PAGE_SIZE = 100;
export const MAX_APPROVAL_INVOICES = 500;
export const APPROVAL_EVENT_PAGE_SIZE = 500;
export const MAX_APPROVAL_EVENT_ROWS = 5000;
export const approvalInvoiceId = z.uuid().transform(value => value.toLowerCase());
export const approvalTimestamp = z.iso.datetime({ offset: true }).refine(value => {
  const fraction = /\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1] || "";
  return fraction.length <= 6 && Number.isFinite(new Date(value).getTime());
});
export type ApprovalRecord = {
  invoiceId: string;
  status: "recorded" | "not_recorded" | "unavailable";
  approvedAt: string | null;
  approvedBy: string | null;
};
export type ApprovalInvoice = { id: string; num?: string; invoiceNumber?: string; invoiceVersion?: number; state?: string };

/** Compare the original PostgreSQL microseconds, not Date's millisecond truncation. */
export function approvalTimeKey(value: string): string {
  if (!approvalTimestamp.safeParse(value).success) throw new AppError("INTERNAL_ERROR");
  const fraction = /\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1] || "";
  return `${new Date(value).toISOString().slice(0, 19)}.${fraction.padEnd(6, "0")}Z`;
}

export function approvalDateTime(value: string): string {
  if (!approvalTimestamp.safeParse(value).success) return "Not recorded";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  }).format(new Date(value));
}
