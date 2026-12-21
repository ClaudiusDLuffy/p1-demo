"use client";

import { useQuery } from "@tanstack/react-query";
import { useDirectoryActor } from "../directory/queries";
import { useCursorPagination } from "../../lib/useCursorPagination";
import { directoryActorScope } from "../../lib/counts/queryKeys";
import { usePortalVisibility } from "../../lib/realtime/browserVisibility";
import { T } from "../../lib/constants";
import { loadPriorityAlerts } from "./api";
import { priorityAlertActorAllowed, priorityAlertsKey } from "./contracts";

const localTime = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Durable, non-dismissible operational notices, not transient toasts or phone
 * push. They disappear when the parent is completed, reassigned, or not P1. */
export function ContractorPriorityAlerts({ onOpen }: { onOpen(workOrderId: string): void }) {
  const actor = useDirectoryActor();
  const visible = usePortalVisibility();
  const { position, next, previous } = useCursorPagination(directoryActorScope(actor));
  const allowed = priorityAlertActorAllowed(actor);
  const query = useQuery({
    queryKey: priorityAlertsKey(actor, position.cursor),
    queryFn: ({ signal }) => loadPriorityAlerts(actor?.id || "", position.cursor, signal),
    enabled: allowed && visible, staleTime: 15_000, gcTime: 60_000, retry: false,
    // Realtime depends on the existing work_orders publication. A bounded
    // foreground-only read also covers missing publications/disconnections;
    // never publish the private receipt ledger or poll a hidden portal.
    refetchInterval: visible ? 30_000 : false, refetchIntervalInBackground: false,
  });
  if (!allowed) return null;
  if (query.isPending) return <div role="status" style={{ color: T.muted, fontSize: 12, marginBottom: 12 }}>Checking priority updates…</div>;
  if (query.isError) return <div role="alert" style={{ marginBottom: 16, padding: 14, border: `1px solid ${T.border}`, borderRadius: 10 }}>
    Priority alerts could not be checked. Your work-order list is still available.{" "}
    <button type="button" className="btn-soft" disabled={query.isFetching} onClick={() => void query.refetch()}>Retry priority alerts</button>
  </div>;
  const page = query.data;
  if (!page || (!page.items.length && !page.hasMore && position.page === 1)) return null;
  return <section aria-label="P1 priority updates" style={{ border: `1px solid ${T.danger}`, borderRadius: 10, padding: 16, marginBottom: 20, overflowWrap: "anywhere" }}>
    <h2 style={{ fontSize: 16, margin: "0 0 6px", color: T.danger }}>Priority upgraded to P1</h2>
    <p style={{ fontSize: 12, color: T.muted, margin: "0 0 12px" }}>7-Eleven upgraded these active work orders. Check the current deadlines below; the SLA clock has not restarted. Times are shown in your device’s local time.</p>
    <div aria-live="polite" aria-atomic="false" style={{ maxHeight: 360, overflowY: "auto" }}>
      {page.items.map(alert => <article key={alert.id} style={{ padding: "12px 0", borderTop: `1px solid ${T.borderSoft}` }}>
        <div style={{ fontWeight: 600 }}>{alert.workOrderNumber}{alert.storeNumber ? ` · Store #${alert.storeNumber}` : ""}: {alert.previousPriority.toUpperCase()} → P1</div>
        <div style={{ fontSize: 12, marginTop: 4 }}>Update received: {localTime(alert.receivedAt)}</div>
        <div style={{ fontSize: 12, marginTop: 4 }}>Response due: {alert.responseDueAt ? localTime(alert.responseDueAt) : "Check work order"}</div>
        <div style={{ fontSize: 12, marginTop: 4 }}>Resolution due: {alert.resolutionDueAt ? localTime(alert.resolutionDueAt) : "Check work order"}</div>
        <button type="button" className="btn-soft" style={{ marginTop: 8 }} onClick={() => onOpen(alert.workOrderId)} aria-label={`Open priority update for ${alert.workOrderNumber}`}>Open work order</button>
      </article>)}
      {!page.items.length && <p>No active P1 updates on this page.</p>}
    </div>
    {(position.page > 1 || page.hasMore) && <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
      <button type="button" className="btn-soft" disabled={position.page === 1 || query.isFetching} onClick={previous}>Newer priority alerts</button>
      <button type="button" className="btn-soft" disabled={!page.hasMore || query.isFetching} onClick={() => next(page.nextCursor)}>Older priority alerts</button>
    </div>}
    <p style={{ fontSize: 11, color: T.muted, margin: "12px 0 0" }}>Saved in the portal—not a phone push notification. Alerts remain while the work is active, P1, and within your current assignment.</p>
  </section>;
}
