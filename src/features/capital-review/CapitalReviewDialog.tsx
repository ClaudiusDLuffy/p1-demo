"use client";
import { useId, useRef, useState, type FormEvent } from "react";
import { Modal } from "../../components/ui/Modal";
import { useUnsavedChangesGuard } from "../../lib/forms/useUnsavedChangesGuard";
import { useDirectoryActor } from "../directory/queries";
import { directoryScopeKey } from "../directory/contracts";
import { canReviewCapital, requestReason, reviewText } from "./contracts";
import { createCapitalRequestAttempt, createCapitalReviewAttempt } from "./commands";
import { useCapitalReviewContext } from "./queries";
import { useCapitalReviewCommand } from "./useCapitalReviewCommand";

export type CapitalDialogChoice = { workOrderId: string; requestId?: string; decision?: "approved" | "declined"; preserveExistingCapital?: boolean };
export function CapitalReviewDialog({ choice, onClose }: { choice: CapitalDialogChoice; onClose(): void }) {
  const actor = useDirectoryActor(); const id = useId(); const textRef = useRef<HTMLTextAreaElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null); const query = useCapitalReviewContext(choice.workOrderId, choice.requestId);
  const context = query.data; const request = context?.requests.find(row => row.id === choice.requestId);
  const scope = JSON.stringify([directoryScopeKey(actor), choice]); const command = useCapitalReviewCommand(scope);
  const review = Boolean(choice.requestId); const approve = choice.decision === "approved";
  // The entry action freezes the staff's intent. A poll or uncertain response
  // must not silently turn decision-only approval into capital reclassification.
  const preservesCapital = review && approve && choice.preserveExistingCapital === true;
  const [text, setText] = useState(""); const [confirmed, setConfirmed] = useState(false); const [invalid, setInvalid] = useState("");
  const dismissal = useUnsavedChangesGuard({ dirty: !command.receipt && Boolean(text || confirmed || command.uncertain),
    busy: command.busy, scopeKey: scope, onClose });
  const allowed = Boolean(context && !query.isError && !query.isFetching && (review
    ? canReviewCapital(actor) && context.actorKind === "staff" && request?.state === "pending"
      && (!approve || (preservesCapital ? request.canRecordExistingCapital : request.canApprove))
    : actor?.role === "contractor" && context.canRequest));
  async function submit(event: FormEvent) {
    event.preventDefault(); if (command.busy || command.receipt) return;
    if (!command.uncertain) {
      if (!(review && approve ? reviewText : requestReason).safeParse(text).success) {
        setInvalid(approve ? "Use a note of up to 1,000 characters, without control characters." : "Enter a reason of 5–1,000 characters."); textRef.current?.focus(); return;
      }
      if (review && !confirmed) { setInvalid("Confirm this decision before saving."); confirmRef.current?.focus(); return; }
      if (!allowed || !context) { setInvalid("Load the current job and request before saving. Refresh or close and reopen this form."); return; }
    }
    setInvalid("");
    await command.send(() => review
      ? createCapitalReviewAttempt(context, choice.requestId!, choice.decision!, text, confirmed)
      : createCapitalRequestAttempt(context, text));
  }
  const title = !review ? "Request capital review" : preservesCapital ? "Record capital request approval" : approve ? "Approve capital request" : "Decline capital request";
  return <><Modal title={title} width={620} dismissDisabled={command.busy} onRequestClose={dismissal.requestClose} initialFocusRef={textRef}>
    <p className="mb-3 break-words font-semibold">{choice.workOrderId}</p>
    {command.receipt ? <div role="status">
      <p>{review ? approve ? command.receipt.approvalMode === "existing_capital_preserved"
        ? "Request approval recorded. The existing capital stage, quote, work authorization and visits were not changed."
        : "Approved and flagged capital. Continue through the existing quote and approval workflow."
        : "Request declined. The contractor can see your explanation. The job has not been changed."
        : command.receipt.request.state === "pending" ? "Request sent to P1 for review. Your job status has not changed."
          : `Request was already ${command.receipt.request.state}. Close to view the decision.`}</p>
      <button type="button" className="btn-primary mt-4 min-h-11" onClick={onClose}>Done</button>
    </div> : <form onSubmit={submit} noValidate>
      {review && request && <blockquote className="mb-4 rounded-lg bg-stone-100 p-3 whitespace-pre-wrap [overflow-wrap:anywhere]">
        <p className="font-semibold">{request.requesterName} · {request.contractorName || "Contractor"}</p><p>{request.reason}</p>
      </blockquote>}
      <p className="mb-3 text-sm">{!review
        ? "Tell P1 why replacement or capital work may be needed. Add supporting photos in this job’s Photos section if available. This request does not flag the job as capital or authorize additional work."
        : preservesCapital ? "This job is already in the capital workflow. Record your approval of the technician’s request now, without re-flagging the job or changing its current stage, quote, work authorization or visits. This does not authorize additional work."
        : approve ? "This moves the job into the existing capital/quote workflow. It does not authorize replacement, submit a quote, or approve additional work."
          : "Explain the decision to the contractor. Declining leaves the job and its existing work unchanged."}</p>
      {query.isPending && <p role="status">Loading current request…</p>}
      {query.isError && <p role="alert">Could not load the current request. <button type="button" className="btn-soft min-h-11" onClick={() => void query.refetch()}>Retry loading request</button></p>}
      {request?.stale && <p role="status" className="mb-3">The assignment or work cycle changed. This request cannot be approved; it can be declined with an explanation.</p>}
      {context && !allowed && !query.isFetching && <p role="status" className="mb-3">{context.blocker || "This decision is no longer available. Refresh the request."}</p>}
      <fieldset disabled={command.busy || command.uncertain} className="min-w-0 border-0 p-0">
        <label htmlFor={`${id}-reason`} className="block font-semibold">{review ? approve ? "Review note (optional)" : "Reason for declining (required)" : "Reason for capital review (required)"}</label>
        <textarea ref={textRef} id={`${id}-reason`} rows={5} value={text} onChange={e => { setText(e.target.value); setInvalid(""); }}
          aria-describedby={`${id}-feedback`} className="mt-2 w-full rounded-lg border border-stone-400 p-3 text-base [overflow-wrap:anywhere]" style={{ minHeight: 120 }} />
        <p className="text-sm">{text.length.toLocaleString()} / 1,000 characters · P1 and the assigned contractor can see the reason and decision.</p>
        {review && <label className="my-4 flex min-h-11 items-start gap-3"><input ref={confirmRef} type="checkbox" checked={confirmed}
          onChange={e => { setConfirmed(e.target.checked); setInvalid(""); }} className="mt-1 h-5 w-5 shrink-0" />
          <span>I reviewed this request and confirm {preservesCapital ? "approving the request while preserving the existing capital workflow"
            : approve ? "flagging this job for the capital/quote workflow" : "declining it with the explanation above"}.</span></label>}
      </fieldset>
      <div id={`${id}-feedback`}>{(invalid || command.error) && <p role="alert" className="my-3 text-red-700">{invalid || command.error}</p>}</div>
      {command.uncertain && <p className="my-3">The fields are locked so Retry checks the same operation safely. Closing does not undo a request that may already have saved.</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-3">
        <button type="button" className="btn-soft min-h-11" disabled={command.busy} onClick={() => dismissal.requestClose("cancel_button")}>Cancel</button>
        <button type="submit" className="btn-primary min-h-11" disabled={command.busy || (!allowed && !command.uncertain)}>
          {command.busy ? "Saving…" : command.uncertain ? "Retry unchanged request" : !review ? "Send request to P1"
            : preservesCapital ? "Record approval only" : approve ? "Approve and flag capital" : "Decline request"}
        </button>
      </div>
    </form>}
  </Modal>{dismissal.dialog}</>;
}
