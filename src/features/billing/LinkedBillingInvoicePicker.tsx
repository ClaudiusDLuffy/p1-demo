"use client";

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "../../components/ui/Input";
import { directoryActorScope } from "../../lib/counts/queryKeys";
import { useDirectoryActor } from "../directory/queries";
import { linkedBillingLookupSchema, type LinkedBillingCandidate } from "./linkedBillingContracts";
import { loadLinkedBillingCandidates } from "./linkedBillingRepository";

export function LinkedBillingInvoicePicker({ sourceWorkOrderId, selected, disabled, onSelect }: {
  sourceWorkOrderId: string; selected: LinkedBillingCandidate | null; disabled: boolean;
  onSelect(candidate: LinkedBillingCandidate | null): void;
}) {
  const fieldId = useId();
  const actor = useDirectoryActor();
  const [fields, setFields] = useState({ workOrderId: "", invoiceNumber: "" });
  const [lookup, setLookup] = useState<typeof fields | null>(null);
  const [error, setError] = useState("");
  const result = useQuery({
    queryKey: ["linked-billing-candidates", directoryActorScope(actor), lookup],
    queryFn: ({ signal }) => loadLinkedBillingCandidates(lookup!.workOrderId, lookup!.invoiceNumber, signal),
    enabled: lookup !== null, staleTime: 0,
  });
  function edit(key: keyof typeof fields, value: string) {
    setFields(current => ({ ...current, [key]: value })); setLookup(null); onSelect(null); setError("");
  }
  function find() {
    const parsed = linkedBillingLookupSchema.safeParse(fields);
    if (!parsed.success || parsed.data.workOrderId === sourceWorkOrderId) {
      setError("Enter a different work order number. The invoice-number filter can stay blank."); return;
    }
    onSelect(null); setError("");
    if (lookup?.workOrderId === parsed.data.workOrderId && lookup.invoiceNumber === parsed.data.invoiceNumber) void result.refetch();
    else setLookup(parsed.data);
  }
  function findAll() {
    const next = { ...fields, invoiceNumber: "" };
    setFields(next); onSelect(null); setError("");
    setLookup(linkedBillingLookupSchema.parse(next));
  }
  return <fieldset disabled={disabled} className="min-w-0 space-y-3 disabled:opacity-70">
    <legend className="mb-2 text-sm font-semibold">1. Search for invoices on the other work order</legend>
    <label htmlFor={`${fieldId}-work`} className="grid gap-1 text-sm">Billing work order number (required)
      <Input id={`${fieldId}-work`} className="w-full min-w-0" value={fields.workOrderId} maxLength={128}
        onChange={event => edit("workOrderId", event.target.value)} placeholder="Enter the other work order number" />
    </label>
    <label htmlFor={`${fieldId}-invoice`} className="grid gap-1 text-sm">Filter by invoice number (optional)
      <Input id={`${fieldId}-invoice`} className="w-full min-w-0" value={fields.invoiceNumber} maxLength={100}
        placeholder="Leave blank to search by work order" aria-describedby={`${fieldId}-invoice-help`}
        onChange={event => edit("invoiceNumber", event.target.value)} />
    </label>
    <p id={`${fieldId}-invoice-help`} className="text-xs">Leave blank to search by work order number, then select an invoice below. Anything entered here, including NA or N/A, is an exact invoice-number filter.</p>
    <button type="button" className="btn-soft" disabled={result.isFetching || disabled} onClick={find}>Find submitted invoices</button>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {lookup && result.isFetching && <p role="status" className="text-sm">Loading submitted invoices…</p>}
    {lookup && result.isError && <p role="alert" className="text-sm text-red-700">Invoices could not be loaded. Try Find submitted invoices again.</p>}
    <p className="text-sm font-semibold">2. Select a portal invoice (required)</p>
    <p className="text-sm">Selecting an invoice enables the confirmation box. Typing its number above does not select it.</p>
    {lookup && result.isSuccess && !result.isFetching && <div className="space-y-2">
      {result.data.items.length === 0 && <><p className="text-sm">No eligible submitted P1 invoices found. Check the work order number and any search filter. Drafts, rejected invoices, quotes, deleted invoices, and contractor bills are excluded.</p>
        {lookup.invoiceNumber && <button type="button" className="btn-soft min-h-11" onClick={findAll}>Search without invoice filter</button>}
        <p className="text-sm">If this work was already billed only in QuickBooks or another external system, cancel this form and choose “Billed outside the portal”. Do not create another invoice for work already billed externally.</p></>}
      {result.data.items.map(candidate => <label key={candidate.invoiceId} className="flex min-w-0 items-start gap-2 rounded-lg border border-p1-border p-3 text-sm">
        <input type="radio" name={`${fieldId}-selection`} className="mt-1 shrink-0" checked={selected?.invoiceId === candidate.invoiceId}
          onChange={() => onSelect(candidate)} />
        <span className="min-w-0 break-words">Invoice #{candidate.invoiceNumber} · {candidate.state}<br />
          {candidate.workOrderId} · {candidate.invoiceDate ?? "Date not recorded"}</span>
      </label>)}
      {result.data.hasMore && <p className="text-sm">More than 25 invoices match. Enter the exact invoice number to find the right one.</p>}
    </div>}
    {selected && <p className="break-words text-sm">Selected invoice: <strong>#{selected.invoiceNumber}</strong> on {selected.workOrderId}.</p>}
  </fieldset>;
}
