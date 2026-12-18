"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Modal } from "../../components/ui/Modal";
import { Input } from "../../components/ui/Input";
import { useUnsavedChangesGuard } from "../../lib/forms/useUnsavedChangesGuard";
import { directoryActorScope } from "../../lib/counts/queryKeys";
import { useDirectoryActor } from "../directory/queries";
import { canRecordExternalBilling } from "../billing/externalBillingContracts";
import { billingDispatchBlockerMessage, billingDispatchReturnError, createBillingDispatchReturnAttempt,
  loadBillingDispatchContext, runBillingDispatchReturnAttempt, type BillingDispatchReceipt } from "./billingDispatchReturn";

export function ReturnBillingOnlyToDispatchModal({ workOrderId, onClose }: { workOrderId: string; onClose(): void }) {
  const actor = useDirectoryActor(), qc = useQueryClient(), id = useId();
  const scope = JSON.stringify([directoryActorScope(actor), workOrderId]);
  const context = useQuery({ queryKey: ["billing-dispatch-return", scope],
    queryFn: ({ signal }) => loadBillingDispatchContext(workOrderId, signal),
    enabled: canRecordExternalBilling(actor), staleTime: 0, retry: false, refetchOnWindowFocus: false });
  const [confirmed, setConfirmed] = useState(false), [note, setNote] = useState("");
  const [busy, setBusy] = useState(false), [uncertain, setUncertain] = useState(false), [error, setError] = useState("");
  const [receipt, setReceipt] = useState<BillingDispatchReceipt | null>(null);
  const sending = useRef(false);
  const attempt = useRef<{ scope: string; run: ReturnType<typeof createBillingDispatchReturnAttempt> } | null>(null);
  const session = useRef({ scope, generation: 0, mounted: true });
  if (session.current.scope !== scope) session.current = { scope, generation: session.current.generation + 1, mounted: true };
  useEffect(() => { session.current.mounted = true; return () => { session.current.mounted = false; session.current.generation++; }; }, []);
  const dismissal = useUnsavedChangesGuard({ dirty: !receipt && Boolean(confirmed || note), busy, scopeKey: scope, onClose });
  const blocker = context.data && billingDispatchBlockerMessage(context.data.blocker);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (sending.current || receipt || !canRecordExternalBilling(actor)) return;
    if (attempt.current && attempt.current.scope !== scope) { setError("Your session changed. Close the form and reopen it before continuing."); return; }
    if (!attempt.current && (!context.data || context.data.workOrderId !== workOrderId || context.isError || context.isFetching || blocker)) {
      setError(blocker || "Wait for the current billing and assignment check before confirming."); return;
    }
    sending.current = true; setBusy(true); setError("");
    const generation = session.current.generation;
    const current = () => session.current.mounted && session.current.scope === scope && session.current.generation === generation;
    try {
      attempt.current ??= { scope, run: createBillingDispatchReturnAttempt(context.data, { confirmed, note }) };
      const saved = await runBillingDispatchReturnAttempt(attempt.current.run);
      if (!current()) return;
      setReceipt(saved); setUncertain(false);
      void qc.invalidateQueries({ predicate: query => /^(work-order|billing|portal-navigation|contractor-workload|invoice)/.test(String(query.queryKey[0])) }).catch(() => undefined);
    } catch (cause) {
      if (!current()) return;
      const safe = billingDispatchReturnError(cause); setError(safe.message); setUncertain(safe.uncertain);
      if (!safe.uncertain) attempt.current = null;
    } finally { if (current()) { sending.current = false; setBusy(false); } }
  }
  if (!canRecordExternalBilling(actor)) return null;
  return <><Modal title="Return to dispatch" description={workOrderId} width={520}
    dismissDisabled={busy} onRequestClose={dismissal.requestClose}>
    {receipt ? <div className="space-y-4">
      <p role="status">Returned to Unassigned. You can now assign a contractor on this same work order.</p>
      <p className="text-sm">No contractor was dispatched, no invoice was created or changed, and no history was deleted. Next, choose “Assign to contractor…”. In Simplified details, expand “Dispatch and billing actions” to find it.</p>
      <div className="flex justify-end"><button type="button" className="btn-primary min-h-11" onClick={onClose}>Done</button></div>
    </div> : <form noValidate onSubmit={save} className="space-y-4">
      <p className="text-sm">Use this only when Straight to Billing was selected by mistake and contractor field work is still needed. The same work order returns to Unassigned; you will choose and dispatch the contractor separately.</p>
      {context.isPending && <p role="status">Checking billing, assignment and visit history…</p>}
      {context.isError && <div className="space-y-2"><p role="alert" className="text-sm text-red-700">{billingDispatchReturnError(context.error).message}</p>
        <button type="button" className="btn-soft min-h-11" disabled={busy} onClick={() => void context.refetch()}>Retry eligibility check</button></div>}
      {blocker && !uncertain && <p role="alert" className="text-sm text-amber-800">{blocker}</p>}
      {context.data && !blocker && <fieldset disabled={busy || uncertain} className="min-w-0 space-y-4">
        <legend className="sr-only">Confirm dispatch recovery</legend>
        <label className="grid gap-2 text-sm" htmlFor={`${id}-note`}>Additional details (optional)
          <Input id={`${id}-note`} maxLength={350} value={note} style={{ minHeight: 44, fontSize: 16 }}
            onChange={event => { setNote(event.target.value); setError(""); }} /></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed}
          onChange={event => { setConfirmed(event.target.checked); setError(""); }} />
          <span>This was sent to billing by mistake. Contractor field work is still needed.</span></label>
      </fieldset>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2"><button type="button" className="btn-soft min-h-11" disabled={busy}
        onClick={() => dismissal.requestClose("cancel_button")}>Cancel</button>
        <button type="submit" className="btn-primary min-h-11"
          disabled={busy || (!uncertain && (!context.data || context.isFetching || context.isError || Boolean(blocker)))}>
          {busy ? "Returning…" : uncertain ? "Retry same request" : "Return to dispatch"}</button></div>
    </form>}
  </Modal>{dismissal.dialog}</>;
}

export function BillingOnlyDispatchRecovery({ workOrderId, billingOnly, status }: {
  workOrderId: string; billingOnly: boolean; status: string;
}) {
  const actor = useDirectoryActor();
  const [open, setOpen] = useState(false);
  if (!canRecordExternalBilling(actor)) return null;
  const scope = JSON.stringify([directoryActorScope(actor), workOrderId]);
  return <>
    {billingOnly && <div role="status" className="card mb-3 space-y-2 border-amber-500 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <div className="font-semibold">Billing only · do not dispatch</div>
      <p>This work order was sent directly to Ready to Bill. Contractor assignment and dispatch notifications are disabled.</p>
      {status === "pending_invoice" && <><p>Sent here by mistake? Return an untouched, unbilled order to Unassigned, then assign a contractor normally.</p>
        <button type="button" className="btn-soft min-h-11" onClick={() => setOpen(true)}>Return to dispatch</button></>}
    </div>}
    {open && <ReturnBillingOnlyToDispatchModal key={scope} workOrderId={workOrderId} onClose={() => setOpen(false)} />}
  </>;
}
