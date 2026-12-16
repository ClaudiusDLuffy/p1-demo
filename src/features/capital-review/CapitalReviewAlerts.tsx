"use client";
import { useState } from "react";
import { useCapitalReviewAlerts } from "./queries";
import { type CapitalCursor } from "./contracts";
import { CapitalReviewDialog, type CapitalDialogChoice } from "./CapitalReviewDialog";
export function CapitalReviewAlertBanner({ onReview }: { onReview(): void }) {
  const query = useCapitalReviewAlerts();
  if (!query.isError && (typeof query.data !== "number" || query.data === 0)) return null;
  return <aside aria-label="Capital request alerts" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400 bg-amber-50 p-4">
    <p role={query.isError ? "alert" : "status"}>{query.isError ? "Capital request alerts could not be refreshed."
      : `${query.data} capital review request${query.data === 1 ? "" : "s"} awaiting P1 review.`}</p>
    {query.isError && <button type="button" className="btn-soft min-h-11" onClick={() => void query.refetch()}>Retry capital alerts</button>}
    <button type="button" className="btn-primary min-h-11" onClick={onReview}>Review capital requests</button>
  </aside>;
}
export function CapitalReviewInbox({ onOpenWorkOrder }: { onOpenWorkOrder(id: string): void }) {
  const [cursors, setCursors] = useState<(CapitalCursor | null)[]>([null]); const cursor = cursors.at(-1) || null;
  const query = useCapitalReviewAlerts(cursor, true); const data = !query.isError && typeof query.data === "object" ? query.data : undefined;
  const [choice, setChoice] = useState<CapitalDialogChoice | null>(null);
  return <section aria-label="Capital review inbox" className="mb-6 rounded-2xl border border-stone-300 bg-white p-4 [overflow-wrap:anywhere]">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">Capital review requests{data ? ` (${data.totalCount})` : ""}</h2>
      <button type="button" className="btn-soft min-h-11" disabled={query.isFetching} onClick={() => { setCursors([null]); void query.refetch(); }}>Refresh capital requests</button></div>
    <p className="mb-3 text-sm">These alerts stay pending until P1 approves or declines them. Opening a job does not clear a request.</p>
    {query.isPending && <p role="status">Loading capital requests…</p>}
    {query.isError && <p role="alert">Could not load capital requests. Use Refresh capital requests to retry.</p>}
    {data?.items.length === 0 && <p role="status">{cursor ? "No more requests on this page. Refresh to see the current queue." : "No pending capital review requests."}</p>}
    {data?.items.map(request => <article key={request.id} className="mb-3 rounded-xl border border-stone-200 p-3">
      <h3 className="font-semibold">{request.workOrderId} · Store #{request.storeNumber || "not recorded"}</h3>
      <p className="text-sm">{request.requesterName} · {request.contractorName || "Contractor"} · {new Date(request.createdAt).toLocaleString()}</p>
      <p className="my-2 whitespace-pre-wrap">{request.reason}</p>
      {request.stale && <p className="text-sm">The assignment or cycle changed. Review before declining this old request; it cannot be approved.</p>}
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" className="btn-soft min-h-11" onClick={() => onOpenWorkOrder(request.workOrderId)}>Open job {request.workOrderId}</button>
        <button type="button" className="btn-primary min-h-11" disabled={query.isFetching || (!request.canApprove && !request.canRecordExistingCapital)}
          onClick={() => setChoice({ workOrderId: request.workOrderId, requestId: request.id, decision: "approved", preserveExistingCapital: request.canRecordExistingCapital })}>
          {request.canRecordExistingCapital ? "Record request approval" : "Review for capital"}</button>
        <button type="button" className="btn-soft min-h-11" disabled={query.isFetching}
          onClick={() => setChoice({ workOrderId: request.workOrderId, requestId: request.id, decision: "declined" })}>Decline with reason</button>
      </div>
    </article>)}
    <div className="flex flex-wrap gap-3">
      {cursors.length > 1 && <button type="button" className="btn-soft min-h-11" disabled={query.isFetching} onClick={() => setCursors(values => values.slice(0, -1))}>Previous capital requests</button>}
      {data?.hasMore && <button type="button" className="btn-soft min-h-11" disabled={query.isFetching} onClick={() => setCursors(values => [...values, data.nextCursor])}>Next capital requests</button>}
    </div>
    {choice && <CapitalReviewDialog key={JSON.stringify(choice)} choice={choice} onClose={() => { setChoice(null); void query.refetch(); }} />}
  </section>;
}
