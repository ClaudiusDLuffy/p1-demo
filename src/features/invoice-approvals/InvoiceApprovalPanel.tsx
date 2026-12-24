"use client";

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { noticeOperator, noticeScope } from "../financial-notifications/contracts";
import { loadInvoiceApprovals } from "./api";
import { approvalDateTime, type ApprovalInvoice } from "./contracts";

function ApprovalRows({ invoices, actorId, scope, batchId }: {
  invoices: readonly ApprovalInvoice[]; actorId: string; scope: readonly string[]; batchId?: string;
}) {
  const ids = invoices.map(invoice => invoice.id.toLowerCase()).sort();
  const versions = invoices.map(invoice => [invoice.id, invoice.invoiceVersion ?? null, invoice.state ?? null]);
  const query = useQuery({
    queryKey: ["invoice-approval-audit", scope, batchId ?? null, ids, versions],
    queryFn: ({ signal }) => loadInvoiceApprovals(actorId, ids, signal, batchId),
    staleTime: 0, retry: false,
  });
  const records = new Map(query.data?.map(record => [record.invoiceId, record]) || []);
  return <>
    <p className="text-xs text-slate-600">
      Recorded staff approval, separate from Invoice Date and QuickBooks entry. All times UTC.
      {batchId ? " For this batch, only approvals recorded on or before staging are shown." : ""}
    </p>
    <button type="button" className="btn-soft" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh approval dates</button>
    {query.isPending && <p role="status">Loading P1 approval dates…</p>}
    {query.isError && <p role="alert">P1 approval dates could not be loaded. Refresh to try again.</p>}
    {!query.isPending && !query.isError && <div className="table-scroll" style={{ marginTop: 8 }}>
      <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
        <caption className="sr-only">Recorded P1 approval dates and approving staff</caption>
        <thead><tr><th scope="col" style={{ textAlign: "left", padding: 6 }}>Invoice</th>
          <th scope="col" style={{ textAlign: "left", padding: 6 }}>P1 approved at (UTC)</th>
          <th scope="col" style={{ textAlign: "left", padding: 6 }}>Approved by</th></tr></thead>
        <tbody>{invoices.map(invoice => {
          const record = records.get(invoice.id.toLowerCase());
          const missing = record?.status === "not_recorded" ? "Not recorded" : "Unavailable";
          return <tr key={invoice.id}>
            <td className="mono" style={{ padding: 6 }}>#{invoice.num || invoice.invoiceNumber || invoice.id}</td>
            <td style={{ padding: 6 }}>{record?.status === "recorded" && record.approvedAt
              ? <time dateTime={record.approvedAt}>{approvalDateTime(record.approvedAt)}</time> : missing}</td>
            <td style={{ padding: 6 }}>{record?.status === "recorded" ? record.approvedBy || "Not recorded" : missing}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
  </>;
}

/** Additive disclosure: ordinary invoice/date/export controls are untouched.
 * Mounting the panel does not read audit history until staff explicitly open it. */
export default function InvoiceApprovalPanel({ invoices, profile, batchId }: {
  invoices: readonly ApprovalInvoice[]; profile: unknown; batchId?: string;
}) {
  const operator = noticeOperator(profile);
  const [open, setOpen] = useState(false);
  const contentId = useId();
  if (!operator || invoices.length === 0) return null;
  return <section aria-label="P1 approval dates" className="card" style={{ margin: "12px 0", padding: 12 }}>
    <button type="button" className="btn-soft" aria-expanded={open} aria-controls={contentId}
      onClick={() => setOpen(value => !value)}>{open ? "Hide P1 approval dates" : "Show P1 approval dates"}</button>
    {open && <div id={contentId}>
      <ApprovalRows key={JSON.stringify([noticeScope(operator), batchId ?? null, invoices.map(invoice => invoice.id)])}
        invoices={invoices} actorId={operator.id} scope={noticeScope(operator)} batchId={batchId} />
    </div>}
  </section>;
}
