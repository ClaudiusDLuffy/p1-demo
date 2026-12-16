"use client";
import { useState } from "react";
import { useCapitalReviewContext } from "./queries";
import { CapitalReviewDialog, type CapitalDialogChoice } from "./CapitalReviewDialog";
export function CapitalReviewPanel({ workOrderId }: { workOrderId: string }) {
  const query = useCapitalReviewContext(workOrderId); const [choice, setChoice] = useState<CapitalDialogChoice | null>(null);
  if (!query.allowed) return null;
  const context = query.data;
  return <section aria-label="Capital review" className="mb-5 rounded-2xl border border-stone-300 bg-white p-4 [overflow-wrap:anywhere]">
    <h2 className="mb-2 text-lg font-semibold">Capital review</h2>
    {query.isPending && <p role="status">Loading capital review…</p>}
    {query.isError && <p role="alert">Could not load capital review. <button type="button" className="btn-soft min-h-11" onClick={() => void query.refetch()}>Refresh capital review</button></p>}
    {context && <>
      {context.actorKind === "contractor" && <><p className="mb-3 text-sm">Think this job needs replacement or capital work? Ask P1 to review it. Continue following your current instructions until P1 confirms the next steps.</p>
        {context.canRequest ? <button type="button" className="btn-soft min-h-11" disabled={query.isFetching} onClick={() => setChoice({ workOrderId })}>Request capital review</button>
          : <p role="status">{context.blocker}</p>}</>}
      {context.actorKind === "staff" && context.requests.length === 0 && <p className="text-sm">No contractor capital requests for this job.</p>}
      {context.requests.map(request => <article key={request.id} className="mt-3 rounded-lg border border-stone-200 p-3">
        <p className="font-semibold">{request.state === "pending" ? "Awaiting P1 review" : request.state === "approved" ? "Capital request approved" : "Capital request declined"}</p>
        <p className="text-sm">{request.requesterName} · {new Date(request.createdAt).toLocaleString()}</p>
        <p className="my-2 whitespace-pre-wrap">{request.reason}</p>
        {request.reviewedAt && <p className="whitespace-pre-wrap text-sm">{request.reviewerName} · {new Date(request.reviewedAt).toLocaleString()}{request.reviewNote ? `\n${request.reviewNote}` : ""}</p>}
        {request.stale && <p className="text-sm">This request belongs to an earlier assignment or work cycle.</p>}
        {context.actorKind === "staff" && request.state === "pending" && <div className="mt-3 flex flex-wrap gap-3">
          <button type="button" className="btn-primary min-h-11"
            onClick={() => setChoice({ workOrderId, requestId: request.id, decision: "approved", preserveExistingCapital: request.canRecordExistingCapital })}
            disabled={query.isFetching || (!request.canApprove && !request.canRecordExistingCapital)}>
            {request.canRecordExistingCapital ? "Record request approval" : "Review for capital"}</button>
          <button type="button" className="btn-soft min-h-11" disabled={query.isFetching}
            onClick={() => setChoice({ workOrderId, requestId: request.id, decision: "declined" })}>Decline with reason</button>
        </div>}
      </article>)}
      {context.requests.length === 10 && <p className="mt-2 text-sm">Showing the 10 most recent requests, with pending reviews first.</p>}
    </>}
    {choice && <CapitalReviewDialog key={JSON.stringify(choice)} choice={choice} onClose={() => { setChoice(null); void query.refetch(); }} />}
  </section>;
}
