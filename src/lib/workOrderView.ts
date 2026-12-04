import { T } from "./constants";
import { evaluateSla } from "./sla/evaluation";

export type WorkOrderSortKey = "sla_due" | "newest" | "oldest" | "priority";

// Contractor-facing active queues follow receipt order. Priority and SLA stay
// visible on each row, while staff operational queues keep their urgency-based
// ordering policies.
export const CONTRACTOR_ACTIVE_WORK_ORDER_SORT: WorkOrderSortKey = "newest";

export type WorkOrderViewRow = {
  createdAt?: string | null;
  created_at?: string | null;
  dispatchedAt?: string | null;
  dispatched_at?: string | null;
  updatedAt?: string | null;
  updated_at?: string | null;
  responseBreachAt?: string | null;
  resolutionBreachAt?: string | null;
  startTimeRaw?: string | null;
  start_time?: string | null;
  startTime?: string | null;
  slaStartedAt?: string | null;
  contractor?: string | null;
  assetMake?: string | null;
  assetModel?: string | null;
  assetSerial?: string | null;
  closedAt?: string | null;
  priority?: string | null;
  status?: string | null;
  isCapital?: boolean | null;
  capitalStatus?: string | null;
  functionalStatus?: string | null;
  functional_status?: string | null;
  hasUnreadNotes?: boolean | null;
  hasPendingSevenElevenSync?: boolean | null;
  pendingSevenElevenSyncCount?: number | string | null;
  hasPendingContractorAttention?: boolean | null;
  pendingContractorAttentionCount?: number | string | null;
};

const CAPITAL_LIFECYCLE_STATUSES = new Set([
  "capital",
  "pending_capital_completion",
]);

export const isCapitalLifecycleStage = (
  wo: WorkOrderViewRow | null | undefined,
) => CAPITAL_LIFECYCLE_STATUSES.has(String(wo?.status || ""));

export const isCapitalWorkOrder = (
  wo: WorkOrderViewRow | null | undefined,
) => Boolean(wo?.isCapital || isCapitalLifecycleStage(wo));

export type WorkOrderProgressActivity = {
  requiresSevenElevenSync?: boolean | null;
  syncedToSevenElevenAt?: string | null;
};

export type WorkOrderActivityVisibility = {
  activityChannel?: string | null;
  isStaffOnly?: boolean | null;
  eventKey?: string | null;
  text?: string | null;
};

export type WorkOrderClosureActivity = WorkOrderActivityVisibility & {
  author?: string | null;
  eventData?: unknown;
};

/**
 * Resolve closure attribution only from an activity that actually closed the
 * work order. Contractor-bill/QuickBooks activity is a separate workflow and
 * must never be presented as the person who closed the job.
 *
 * Activities arrive newest-first, so the first matching close also handles a
 * work order that was reopened and closed again.
 */
export const resolveWorkOrderClosedBy = (
  activities: WorkOrderClosureActivity[] | null | undefined,
) => {
  for (const activity of activities || []) {
    const text = String(activity?.text || "").trim();
    const explicitCloser = text.match(
      /^Work order closed(?: without an invoice)? by (.+?)(?:\.)?$/i,
    )?.[1]?.trim();
    if (explicitCloser) return explicitCloser;

    const eventData = activity?.eventData;
    const action = eventData
      && typeof eventData === "object"
      && !Array.isArray(eventData)
      && "action" in eventData
      ? String((eventData as { action?: unknown }).action || "")
      : "";
    const isBillingClose = activity?.eventKey === "staff_billing"
      && (action === "billed_to_7_eleven" || /work order closed\.?$/i.test(text));
    const isNoInvoiceClose = activity?.eventKey === "work_order_closed_without_invoice";
    const isFollowUpClose = activity?.eventKey
      === "work_order_follow_up_closed_without_additional_billing";
    const isExternalBillingClose = activity?.eventKey === "work_order_billed_externally";
    const isLinkedBillingClose = activity?.eventKey === "work_order_billed_under_another";
    const isBillingReconciliation = activity?.eventKey === "work_order_billing_closeout_reconciled";
    if (!isBillingClose && !isNoInvoiceClose && !isFollowUpClose && !isExternalBillingClose && !isLinkedBillingClose && !isBillingReconciliation) continue;

    const author = String(activity?.author || "").trim();
    if (author && author.toLowerCase() !== "system") return author;
  }
  return null;
};

export const isInternalWorkOrderActivity = (
  activity?: WorkOrderActivityVisibility | null,
) => {
  const text = String(activity?.text || "");
  return Boolean(activity?.isStaffOnly)
    || activity?.activityChannel === "internal_note"
    || activity?.eventKey === "staff_billing"
    || activity?.eventKey === "work_order_billed_externally"
    || activity?.eventKey === "work_order_billed_under_another"
    || activity?.eventKey === "work_order_billing_coverage_added"
    || activity?.eventKey === "work_order_billing_closeout_reconciled"
    || activity?.eventKey === "work_order_reassigned"
    || activity?.eventKey === "work_order_assignment"
    || activity?.eventKey === "work_order_unassigned"
    || /^Reassigned from .+ to .+ by .+\.$/i.test(text)
    || /^(?:Dispatched|Assigned) to .+\.$/i.test(text)
    || /^Work order unassigned by .+\.$/i.test(text)
    || /^P1 invoice #[^ ]+ (?:created|updated|draft updated|prepared|billed)/i.test(text)
    || /^7-Eleven portal updated\. Moved to (?:pending invoice|Pending 7-Eleven Submission)\.$/i.test(text);
};

const priorityRank: Record<string, number> = {
  p1: 1,
  p2: 2,
  p3: 3,
  p4: 4,
  p5: 5,
};

const toTime = (value: unknown) => {
  if (!value || typeof value !== "string") return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
};

export const getCreatedTime = (wo?: WorkOrderViewRow | null) =>
  toTime(wo?.createdAt || wo?.created_at || wo?.dispatchedAt || wo?.dispatched_at) || 0;

export const getUpdatedTime = (wo?: WorkOrderViewRow | null) =>
  toTime(wo?.updatedAt || wo?.updated_at || wo?.createdAt || wo?.created_at) || getCreatedTime(wo);

export const getSlaDueTime = (wo?: WorkOrderViewRow | null, now: Date = new Date()) => evaluateSla(wo, now).dueTime;

export const formatRelativeTime = (value: unknown) => {
  const time = typeof value === "number" ? value : toTime(value);
  if (!time) return null;

  const diff = time - Date.now();
  const abs = Math.abs(diff);
  const mins = Math.max(1, Math.round(abs / 60000));
  const suffix = diff >= 0 ? "from now" : "ago";

  if (mins < 60) return diff >= 0 ? `in ${mins}m` : `${mins}m ${suffix}`;

  const hrs = Math.round(mins / 60);
  if (hrs < 24) return diff >= 0 ? `in ${hrs}h` : `${hrs}h ${suffix}`;

  const days = Math.round(hrs / 24);
  if (days < 14) return diff >= 0 ? `in ${days}d` : `${days}d ${suffix}`;

  const weeks = Math.round(days / 7);
  return diff >= 0 ? `in ${weeks}w` : `${weeks}w ${suffix}`;
};

export const formatShortDateTime = (value: unknown) => {
  const time = typeof value === "number" ? value : toTime(value);
  if (!time) return null;
  return new Date(time).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
};

export const formatDateWithRelative = (value: unknown) => {
  const date = formatShortDateTime(value);
  const rel = formatRelativeTime(value);
  if (!date) return "Not set";
  return rel ? `${date} | ${rel}` : date;
};

export const getWorkOrderDateMeta = (wo?: WorkOrderViewRow | null) => {
  const due = getSlaDueTime(wo);
  return {
    created: formatDateWithRelative(getCreatedTime(wo)),
    updated: formatDateWithRelative(getUpdatedTime(wo)),
    slaDue: due !== null ? formatDateWithRelative(due) : "No SLA due",
  };
};

export const getSlaAgingStyle = (wo?: WorkOrderViewRow | null, now: Date = new Date()) => {
  const state = evaluateSla(wo, now);
  const due = state.dueTime;
  if (due === null) {
    return {
      label: "No SLA",
      color: T.subtle,
      bg: T.borderSoft,
      ring: T.border,
    };
  }

  const hours = state.remainingHours ?? Infinity;
  if (state.breached) {
    return {
      label: "Breached",
      color: T.danger,
      bg: T.dangerSoft,
      ring: "#EBC3BC",
    };
  }

  if (hours <= 2) {
    return {
      label: "Due soon",
      color: T.danger,
      bg: T.dangerSoft,
      ring: "#EBC3BC",
    };
  }

  if (hours <= 8) {
    return {
      label: "At risk",
      color: T.warn,
      bg: T.warnSoft,
      ring: "#EED9A6",
    };
  }

  return {
    label: "On track",
    color: T.success,
    bg: T.successSoft,
    ring: "#CFDED3",
  };
};

export const getWorkOrderActionReasons = (
  wo: WorkOrderViewRow | null | undefined,
  isManager: boolean,
) => {
  if (!wo || wo.status === "closed") return [];

  const reasons: string[] = [];
  if (isManager) {
    if (wo.status === "unassigned") reasons.push("Assignment needed");
    if (wo.status === "completed" || wo.status === "pending_invoice") reasons.push("Invoice needed");
    if (wo.status === "pending_approval") reasons.push("Approval follow-up");
    if (wo.status === "capital") reasons.push("Capital review");
    if (wo.hasUnreadNotes) reasons.push("Unread activity");
    if (workOrderHasPendingSevenElevenSync(wo)) {
      reasons.push("7-Eleven update pending");
    }
  } else if (
    wo.hasPendingContractorAttention
    || Number(wo.pendingContractorAttentionCount || 0) > 0
  ) {
    reasons.push("Response requested");
  }

  return [...new Set(reasons)];
};

export const workOrderNeedsAction = (
  wo: WorkOrderViewRow | null | undefined,
  isManager: boolean,
) =>
  getWorkOrderActionReasons(wo, isManager).length > 0;

export const workOrderHasPendingSevenElevenSync = (
  wo: WorkOrderViewRow | null | undefined,
) => Boolean(
  workOrderCanEnterSevenElevenQueue(wo)
  && (
    wo?.hasPendingSevenElevenSync
    || Number(wo?.pendingSevenElevenSyncCount || 0) > 0
  )
);

// A persisted activity flag is the source of truth. Do not hide it behind the
// work-order status: check-in, pause/checkout, and job notes require portal
// updates while the technician is still working the call.
export const workOrderCanEnterSevenElevenQueue = (
  wo: WorkOrderViewRow | null | undefined,
) => Boolean(wo);

export const canFlagWorkOrderCapital = (
  wo: WorkOrderViewRow | null | undefined,
) => Boolean(wo?.status && [
  "assigned",
  "wip",
  "parts",
  "completed",
  "pending_invoice",
  "pending_approval",
  "pending_payment",
].includes(wo.status));

/**
 * Keep the caller's existing SLA/date/priority order within each group while
 * lifting every work order with an unsynced 7-Eleven update to the top.
 */
export const prioritizePendingSevenElevenUpdates = <T extends WorkOrderViewRow>(
  items: T[],
) => [...items].sort((a, b) =>
  Number(workOrderHasPendingSevenElevenSync(b))
  - Number(workOrderHasPendingSevenElevenSync(a))
);

export const getWorkOrderProgressSteps = (
  wo: WorkOrderViewRow | null | undefined,
  activities: WorkOrderProgressActivity[] = [],
) => {
  const status = wo?.status || "";
  const workStarted = Boolean(wo?.startTime || wo?.startTimeRaw || wo?.start_time);
  const dispatched = Boolean(wo?.dispatchedAt || wo?.dispatched_at || wo?.contractor || workStarted);
  const assetCaptured = Boolean(wo?.assetMake && wo?.assetModel && wo?.assetSerial);
  const reachedCompleted = wo?.functionalStatus === "Completed";
  const trackedSyncUpdates = activities.filter((activity) => activity.requiresSevenElevenSync);
  const reachedPortalUpdated = workOrderHasPendingSevenElevenSync(wo)
    ? false
    : trackedSyncUpdates.length > 0
      ? trackedSyncUpdates.every((activity) => Boolean(activity.syncedToSevenElevenAt))
      : ["pending_invoice", "pending_approval", "closed"].includes(status);

  const rawSteps = [
    { label: "Created", condition: true },
    { label: "Dispatched", condition: dispatched },
    { label: "Work started", condition: workStarted },
    { label: "Asset captured", condition: assetCaptured },
    { label: "Completed", condition: reachedCompleted },
    { label: "7-Eleven updated", condition: reachedPortalUpdated },
    { label: "Closed", condition: Boolean(wo?.closedAt) },
  ];

  let previousDone = true;
  return rawSteps.map((step) => {
    // Staff can verify completion without inventing missing check-in or asset
    // data. Show that known fact, but do not backfill earlier steps or advance
    // the subsequent 7-Eleven/billing progress through those missing records.
    const done = step.condition && (step.label === "Completed" || previousDone);
    if (!done) previousDone = false;
    return { label: step.label, done };
  });
};

export const sortWorkOrders = <T extends WorkOrderViewRow>(
  items: T[],
  sortBy: WorkOrderSortKey,
  now: Date = new Date(),
) => {
  const rows = [...items];
  rows.sort((a, b) => {
    if (sortBy === "priority") {
      const pr = (priorityRank[a?.priority ?? ""] || 99) - (priorityRank[b?.priority ?? ""] || 99);
      if (pr !== 0) return pr;
      return (getSlaDueTime(a, now) ?? Number.MAX_SAFE_INTEGER) - (getSlaDueTime(b, now) ?? Number.MAX_SAFE_INTEGER);
    }

    if (sortBy === "oldest") {
      return getCreatedTime(a) - getCreatedTime(b);
    }

    if (sortBy === "newest") {
      return getCreatedTime(b) - getCreatedTime(a);
    }

    const aDue = getSlaDueTime(a, now);
    const bDue = getSlaDueTime(b, now);
    if (aDue !== null && bDue !== null && aDue !== bDue) return aDue - bDue;
    if (aDue !== null && bDue === null) return -1;
    if (aDue === null && bDue !== null) return 1;
    return getCreatedTime(b) - getCreatedTime(a);
  });

  return rows;
};
