"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Modal } from "../../components/ui/Modal";
import { Input } from "../../components/ui/Input";
import { useUnsavedChangesGuard } from "../../lib/forms/useUnsavedChangesGuard";
import { directoryActorScope } from "../../lib/counts/queryKeys";
import { timezoneForWorkOrder } from "../../lib/billingRules";
import { useDirectoryActor } from "../directory/queries";
import { canRecordExternalBilling } from "../billing/externalBillingContracts";
import { createStaffCompletionAttempt, loadStaffCompletionContext, runStaffCompletionAttempt,
  staffCompletionError, type StaffCompletionReceipt } from "./staffFieldCompletion";

export function StaffFieldCompletionModal({ workOrderId, onClose, onContinue }: {
  workOrderId: string; onClose(): void; onContinue(): void;
}) {
  const actor = useDirectoryActor(), qc = useQueryClient(), id = useId();
  const scope = JSON.stringify([directoryActorScope(actor), workOrderId]);
  const context = useQuery({ queryKey: ["staff-field-completion", scope],
    queryFn: ({ signal }) => loadStaffCompletionContext(workOrderId, signal),
    enabled: canRecordExternalBilling(actor), staleTime: 0, retry: false, refetchOnWindowFocus: false });
  const [confirmed, setConfirmed] = useState(false), [actualTime, setActualTime] = useState(""), [note, setNote] = useState("");
  const [busy, setBusy] = useState(false), [uncertain, setUncertain] = useState(false), [error, setError] = useState("");
  const [receipt, setReceipt] = useState<StaffCompletionReceipt | null>(null);
  const sending = useRef(false), attempt = useRef<ReturnType<typeof createStaffCompletionAttempt> | null>(null);
  const session = useRef({ scope, generation: 0, mounted: true });
  if (session.current.scope !== scope) session.current = { scope, generation: session.current.generation + 1, mounted: true };
  useEffect(() => { session.current.mounted = true; return () => { session.current.mounted = false; session.current.generation++; }; }, []);
  const dismissal = useUnsavedChangesGuard({ dirty: !receipt && Boolean(confirmed || actualTime || note), busy, scopeKey: scope, onClose });
  async function save(event: FormEvent) {
    event.preventDefault();
    if (sending.current || receipt || !canRecordExternalBilling(actor)) return;
    if (!attempt.current && (!context.data || context.isError || context.isFetching)) {
      setError("Wait for the current work order and visit check before confirming."); return;
    }
    sending.current = true; setBusy(true); setError("");
    const generation = session.current.generation;
    const current = () => session.current.mounted && session.current.scope === scope && session.current.generation === generation;
    try {
      attempt.current ??= createStaffCompletionAttempt(context.data, { confirmed, actualTime, note });
      const saved = await runStaffCompletionAttempt(attempt.current);
      if (!current()) return;
      setReceipt(saved); setUncertain(false);
      void qc.invalidateQueries({ predicate: query => /^(work-order|billing|portal-navigation|invoice|recorded-billing|staff-field-completion)/.test(String(query.queryKey[0])) }).catch(() => undefined);
    } catch (cause) {
      if (!current()) return;
      const safe = staffCompletionError(cause); setError(safe.message); setUncertain(safe.uncertain);
      if (!safe.uncertain) attempt.current = null;
    } finally { if (current()) { sending.current = false; setBusy(false); } }
  }
  if (!canRecordExternalBilling(actor)) return null;
  return <><Modal title="Confirm work is complete" description={workOrderId} width={540}
    dismissDisabled={busy} onRequestClose={dismissal.requestClose}>
    {receipt ? <div className="space-y-4">
      <p role="status">Field work is complete. Staff confirmation has been recorded.</p>
      <p className="text-sm">No invoice was created, billed or paid. {receipt.visitId ? "The existing visit now has the actual checkout you supplied." : "No technician visit or completion time was invented."} Review the appropriate billing outcome before sending this job to History.</p>
      <div className="flex flex-wrap justify-end gap-2"><button type="button" className="btn-soft min-h-11" onClick={onClose}>Done</button>
        <button type="button" className="btn-primary min-h-11" onClick={onContinue}>Review close-out options</button></div>
    </div> : <form noValidate onSubmit={save} className="space-y-4">
      <p className="text-sm">Use this only after verifying the field work is finished, even if the technician has not completed it in the portal. This records your confirmation; billing remains separate.</p>
      {context.isPending && <p role="status">Checking current work and visits…</p>}
      {context.isError && <div className="space-y-2"><p role="alert" className="text-sm text-red-700">{staffCompletionError(context.error).message}</p>
        <button type="button" className="btn-soft min-h-11" disabled={busy} onClick={() => void context.refetch()}>Retry work check</button></div>}
      {context.data && <fieldset disabled={busy || uncertain} className="min-w-0 space-y-4">
        <legend className="sr-only">Staff verification</legend>
        {context.data.openVisit && <p className="text-sm">A technician visit is still open. Enter its actual checkout below; this will close that existing visit and record you as the staff member who entered it.</p>}
        <label className="grid min-w-0 gap-2 text-sm" htmlFor={`${id}-time`}>
          {context.data.openVisit ? "Actual checkout date and time (required)" : "Actual completion date and time (optional)"}
          <Input id={`${id}-time`} className="w-full min-w-0" style={{ minHeight: 44, fontSize: 16 }} type="datetime-local"
            value={actualTime} onChange={event => { setActualTime(event.target.value); setError(""); }} /></label>
        <p className="text-xs">Store time zone: {timezoneForWorkOrder(context.data)}. {context.data.openVisit ? "Use the verified checkout, not the time you are entering this form." : "Leave blank if unknown. Only the staff confirmation time will be recorded; existing visit times stay unchanged."}</p>
        <label className="grid gap-2 text-sm" htmlFor={`${id}-note`}>Additional details (optional)
          <Input id={`${id}-note`} maxLength={350} value={note} style={{ minHeight: 44, fontSize: 16 }} onChange={event => { setNote(event.target.value); setError(""); }} /></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed}
          onChange={event => { setConfirmed(event.target.checked); setError(""); }} />
          <span>I verified that field work is complete. This does not confirm billing or payment.</span></label>
      </fieldset>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2"><button type="button" className="btn-soft min-h-11" disabled={busy}
        onClick={() => dismissal.requestClose("cancel_button")}>Cancel</button>
        <button type="submit" className="btn-primary min-h-11" disabled={busy || (!uncertain && (!context.data || context.isFetching || context.isError))}>
          {busy ? "Confirming…" : uncertain ? "Retry same request" : "Confirm work is complete"}</button></div>
    </form>}
  </Modal>{dismissal.dialog}</>;
}
