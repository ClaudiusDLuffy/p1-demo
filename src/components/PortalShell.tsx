"use client";
// @ts-nocheck
import { apiFetch } from "../lib/errors/apiFetch";
import { DirectoryScopeProvider, useDirectoryLabels } from "../features/directory/queries";
import { DirectorySelect } from "../features/directory/DirectorySelect";
import { directoryScopeKey } from "../features/directory/contracts";
import { loadDirectorySelection } from "../features/directory/api";
import { loadWorkOrderById } from "../features/work-orders/data/workOrderReadRepository";
import { noInvoiceCloseSnapshotMatches } from "../lib/workOrderCloseOut";
import { normalizeUnknownError, safeErrorMessage } from "../lib/errors/normalizeUnknown";
import { useState, useEffect, useCallback, useMemo, useRef, type ChangeEvent } from "react";
import { createWorkOrderCreationAttempt } from "../lib/workOrderCreationCommand";
import { AssignmentCommandError } from "../lib/workOrderAssignmentCommands";
import dynamic from "next/dynamic";
import Image from "next/image";
import { useQueryClient } from "@tanstack/react-query";
import {
  insertWorkOrder, findExistingWoId, markWorkOrderNotesSeen,
} from "../lib/db";
import { supabase } from "../lib/supabase/client";
import { priorityEditSlaPatch } from "../lib/sla/priorityEdit";
import { slaLabel, slaRemaining } from "../lib/slaDisplay";
import { Modal, requestTopModalClose } from "./ui/Modal";
import { useUnsavedChangesGuard } from "../lib/forms/useUnsavedChangesGuard";
import { hasDirtySensitiveForms } from "../lib/forms/dirtyFormRegistry";
import { hasCurrentSensitiveDrafts } from "../lib/drafts/browserDraftSession";
import { isShellActionForm, shellFormSnapshot, validatePauseWorkForm } from "../lib/forms/portalFormDismissal";
import { Input } from "./ui/Input";
import { DatePickerField, TimePickerField } from "./ui/DateTimePicker";
import { Sel } from "./ui/Sel";
import { TA } from "./ui/TA";
import { Avatar } from "./ui/Avatar";
import { Field } from "./ui/Field";
import { Ico } from "./ui/Ico";
import { BtnSpinner, BtnSpinnerDark } from "./ui/BtnSpinner";
import { CopyWorkOrderButton } from "./ui/CopyWorkOrderButton";
import ClientDiagnostics from "./ClientDiagnostics";
import { reportClientFailure } from "../lib/clientDiagnostics";
import LoginForm from "../features/auth/LoginForm";
import useAuth from "../features/auth/useAuth";
import useWorkOrders from "../features/work-orders/useWorkOrders";
import KanbanBoard from "../features/work-orders/KanbanBoard";
import WorkOrderList from "../features/work-orders/WorkOrderList";
import WorkOrderDetail from "../features/work-orders/WorkOrderDetail";
import { PortalNavigation } from "./PortalNavigation";
import { BetaBadge } from "./ui/BetaBadge";
import AdministrativeTransferAction from "../features/work-orders/AdministrativeTransferAction";
import CloseReopenedFollowUpModal from "../features/work-orders/CloseReopenedFollowUpModal";
import HistoryView from "../features/work-orders/HistoryView";
import MyJobs from "../features/work-orders/MyJobs";
import CapitalProjects from "../features/work-orders/CapitalProjects";
import SimplifiedWorkspace from "../features/simplified-work/SimplifiedWorkspace";
import { VA_COORDINATOR_LABEL, VA_COORDINATOR_ROLE } from "../features/va-coordinator/contracts";
import {
  useVaCoordinatorAttachments,
  useVaCoordinatorTechnicianNotes,
  useVaCoordinatorWorkOrder,
} from "../features/va-coordinator/queries";
import { useVaCoordinatorNoteTransfer } from "../features/va-coordinator/hooks/useVaCoordinatorNoteTransfer";
import { useVaCoordinatorSevenElevenUpdate } from "../features/va-coordinator/hooks/useVaCoordinatorSevenElevenUpdate";
import {
  mapVaCoordinatorDetailsToPortalModel,
  mapVaCoordinatorWorkOrderToPortalModel,
} from "../features/va-coordinator/vaCoordinatorPortalModel";
import type { PortalAuthProfile } from "../features/auth/authProfile";
import MySchedule from "../features/schedule/MySchedule";
import {
  WORK_ORDER_BY_ID_KEY,
  WORK_ORDERS_KEY,
  useWorkOrderByIdQuery,
  useWorkOrderDetailsQuery,
  usePortalNavigationSummaryQuery,
} from "../features/work-orders/queries";
import InvoiceList from "../features/invoices/InvoiceList";
import InvoiceDetail from "../features/invoices/InvoiceDetail";
import useInvoices from "../features/invoices/useInvoices";
import {
  useInvoiceByIdQuery,
} from "../features/invoices/queries";
import ContractorList from "../features/contractors/ContractorList";
import SubDispatchView from "../features/contractors/SubDispatchView";
import StaffWorkHub from "../features/staff-work/StaffWorkHub";
import ReceivingDispatchQueue from "../features/receiving-dispatch/ReceivingDispatchQueue";
import { CapitalReviewAlertBanner, CapitalReviewInbox } from "../features/capital-review/CapitalReviewAlerts";
import { ContractorPriorityAlerts } from "../features/priority-alerts/ContractorPriorityAlerts";
import {
  addStaffWorkTodo,
  completeStaffWorkTodo,
  markStaffWorkOrderRead,
  transferStaffWorkTodo,
} from "../features/staff-work/queries";
import {
  buildStaffWorkRows,
  latestContractorActivityAt,
  type StaffWorkFilter,
  type StaffWorkRow,
} from "../features/staff-work/workQueue";
import Dashboard from "../features/dashboard/Dashboard";
import AddressBookModal from "../features/contacts/AddressBookModal";
import BillingProfitCalculator from "../features/billing/BillingProfitCalculator";
import {
  BILLING_INVOICES_KEY,
  useBillingInvoiceByIdQuery,
} from "../features/billing/queries";
import {
  billingInvoiceByIdKey,
  WORK_ORDER_NTE_WAIT_INDICATORS_KEY,
} from "../features/billing/billingQueryKeys";
import { directoryActorScope } from "../lib/counts/queryKeys";
import {
  T, PRIORITY, MONTHS, WEEKDAYS,
} from "../lib/constants";
import {
  buildBottomNavigationItems,
  buildPortalNavigationItems,
  portalNavigationRole,
  portalPageTitle,
} from "../lib/portalNavigationItems";
import {
  dateTimeInputPartsInTimeZone,
  storeLocalDateTimeToIso,
  timezoneForWorkOrder,
} from "../lib/billingRules";
import {
  PORTAL_HISTORY_KEY,
  portalUrlForView,
  portalViewFromHistoryState,
  portalViewKey,
  writePortalHistoryStateSafely,
  type PortalViewState,
} from "../lib/portalNavigation";
import { assertStaffInvoiceIntegrity } from "../lib/staffInvoiceIntegrity";
import { isInvoiceController } from "../lib/staffPermissions";
import { canonicalSevenElevenWorkOrderId } from "../lib/workOrderIdentity";
import {
  isCapitalLifecycleStage,
  isCapitalWorkOrder,
} from "../lib/workOrderView";
import { shouldRefreshPortal } from "../lib/portalRefresh";
import { usePortalRealtime } from "../lib/realtime/usePortalRealtime";
import { invalidatePortalPlan } from "../lib/realtime/realtimeBatcher";
import { isPortalVisible, usePortalVisibility } from "../lib/realtime/browserVisibility";
import { selectedWorkOrderReadVisible, selectedWorkOrderDetailVisible } from "../lib/realtime/portalReadVisibility";
import {
  WORK_ORDER_REOPEN_REASON_MAX_LENGTH,
  normalizeWorkOrderReopenReason,
  validateWorkOrderReopenReason,
  workOrderReopenOptions,
  type ReopenableWorkOrder,
  type WorkOrderReopenMode,
} from "../lib/workOrderReopen";
import { billingApiFetch as billingFetch } from "../lib/billingApi";
import { useInvoiceDocumentAction } from "../features/invoices/useInvoiceDocumentAction";
import { captureStaffInvoiceSnapshot, createStaffFinancialAttempt } from "../lib/staffFinancialClient";
import type { InvoiceFeedbackReporter } from "../lib/invoiceActionFeedback";
import { invoiceDetailRouteFromUrl } from "../lib/invoiceDetailRoute";

const InvoiceCreateModal = dynamic(
  () => import("../features/invoices/InvoiceCreateModal"),
  { ssr: false }
);

const BillingInvoiceList = dynamic(
  () => import("../features/billing/BillingInvoiceList"),
  { ssr: false }
);

const BillingInvoiceCreateModal = dynamic(
  () => import("../features/billing/BillingInvoiceCreateModal"),
  { ssr: false }
);

const BillingInvoiceDetail = dynamic(
  () => import("../features/billing/BillingInvoiceDetail"),
  { ssr: false }
);

const StaffContractorPreview = dynamic(
  () => import("../features/contractor-preview/StaffContractorPreview"),
  { ssr: false }
);

const WorkOrderCreateForm = dynamic(
  () => import("../features/work-orders/WorkOrderCreateForm"),
  { ssr: false }
);

const ManageAccountModal = dynamic(
  () => import("../features/auth/ManageAccountModal"),
  { ssr: false }
);

async function notificationFetch(path: string, body: Record<string, unknown>) {
  const sb = supabase();
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return;

  try {
  await apiFetch(path, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  } catch { void reportClientFailure({ source: "notification_request", message: "RESULT_UNCONFIRMED" }); }
}

type ReopenTarget = ReopenableWorkOrder & {
  id: string;
  status: string;
};

// ===============================================================
//  THEME - Claude-inspired warm palette. Tokens are the source of truth.
// ===============================================================
// ===============================================================
//  REAL P1 TEAM + CONTRACTORS (from Jeremy's email, Apr 20 2026)
// ===============================================================
// Demo quick-access buttons on the login screen (clicks pre-fill email + sign in).
// Real user/profile data loads from Supabase after successful auth.
// ===============================================================
//  7-ELEVEN PRIORITY ENUM (real format: P1 Critical, P2 Emergency, etc)
// ===============================================================
// Internal pipeline state (our kanban)

// 7-Eleven's Functional Status field (what Gustavo's SLA breach hinged on)
// ===============================================================
//  TRADE / TERRITORY ROUTING
// ===============================================================
// Map 7-Eleven's Line of Service / Category -> our internal trade tags
const SERVICE_TO_TRADES = (service: string, category: string) => {
  const s = `${service} ${category}`.toLowerCase();
  const tags: string[] = [];
  if (/slurp/.test(s)) tags.push("slurpee");
  if (/frozen beverage|slurp/.test(s)) tags.push("slurpee");
  if (/fountain|cold beverage|beverage/.test(s)) tags.push("beverage");
  if (/ice merchandiser|ice /.test(s)) tags.push("ice");
  if (/refriger|freezer|cooler/.test(s)) tags.push("refrigeration");
  if (/hvac|heating|air cond/.test(s)) tags.push("hvac");
  if (/plumb|drain/.test(s)) tags.push("plumbing");
  if (/grease trap|septic/.test(s)) tags.push("grease");
  if (/hot food|oven|grill/.test(s)) tags.push("hotfood");
  return tags.length ? tags : ["refrigeration"]; // fallback
};

// City -> (state normalized) for territory matching
const normalizeCity = (loc: string) => (loc || "").toLowerCase().split(",")[0].trim();
// Pick best contractor for a ticket: must match at least one trade AND territory
const contractorFor = (city: string, tradeTags: string[], contractors: any[]) => {
  const c = normalizeCity(city);
  const scored = contractors
    .filter(u => u.role === "contractor")
    .map(u => {
      const terrMatch = u.territory?.toLowerCase().split(",")[0].trim() === c || u.territory?.toLowerCase().includes(c);
      const tradeMatch = (u.trades || []).some((t: string) => tradeTags.includes(t));
      return { id: u.id, score: (terrMatch ? 10 : 0) + (tradeMatch ? 5 : 0) + ((u.trades || []).filter((t: string) => tradeTags.includes(t)).length), terrMatch, tradeMatch };
    })
    .filter(s => s.terrMatch && s.tradeMatch)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.id || null;
};

// ===============================================================
//  DATE + SLA HELPERS
// ===============================================================
const timeNow = () => { const d = new Date(), h = d.getHours(), m = d.getMinutes(), ap = h >= 12 ? "PM" : "AM"; return `${h > 12 ? h - 12 : h || 12}:${m < 10 ? "0" + m : m} ${ap}`; };
const dateShort = (d = new Date()) => `${MONTHS[d.getMonth()]} ${d.getDate()}`;
const dateNow = () => `${dateShort()}, ${timeNow()}`;
const dateLong = (d = new Date()) => `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
const isOpenState = (state: string) => !["completed", "pending_invoice", "pending_approval", "pending_capital_completion", "closed", "capital"].includes(state);
const activeStatuses = ["unassigned", "assigned", "wip", "parts"];
const closingStatuses = ["completed", "pending_invoice", "pending_approval", "pending_capital_completion", "closed"];

// A closed WO lingers on the active board for 24h after closed_at,
// then lives only in History. A closed WO with no closed_at is treated as
// already archived (History only) so the board never lingers on undated rows.
const CLOSED_LINGER_MS = 24 * 60 * 60 * 1000;
const isArchivedClosed = (w: any) =>
  w.status === "closed" && (!w.closedAt || (Date.now() - new Date(w.closedAt).getTime()) > CLOSED_LINGER_MS);

// ===============================================================
//  SEED WORK ORDERS - real 7-Eleven field shapes
// ===============================================================
// Helper: hours ago -> ISO
const hoursAgo = (n: number) => new Date(Date.now() - n * 3600 * 1000).toISOString();


// ===============================================================
//  P1 BUSINESS INFO (from invoice 6556)
// ===============================================================
// 7-Eleven corporate AP - where all invoices are billed

// Line item types matching real P1 invoice (6556)

// Helper: compute line amount
const lineAmount = (l: any) => (parseFloat(l.qty) || 0) * (parseFloat(l.rate) || 0);
const invSubtotal = (lines: any[]) => lines.reduce((s, l) => s + lineAmount(l), 0);
const invTotal = (lines: any[], tax: number) => invSubtotal(lines) + (parseFloat(tax as any) || 0);

// ===============================================================
//  INITIAL INVOICES - including the REAL Invoice 6556
// ===============================================================

// ===============================================================
//  US CITY COORDS - expanded beyond Florida
// ===============================================================
const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  dallas: { lat: 32.7767, lng: -96.797 },
  plano: { lat: 33.0198, lng: -96.6989 },
  houston: { lat: 29.7604, lng: -95.3698 },
  yorktown: { lat: 37.2388, lng: -76.5097 },
  "virginia beach": { lat: 36.8529, lng: -75.978 },
  tampa: { lat: 27.9506, lng: -82.4572 },
  orlando: { lat: 28.5383, lng: -81.3792 },
  kissimmee: { lat: 28.292, lng: -81.4076 },
  melbourne: { lat: 28.0836, lng: -80.6081 },
  "daytona beach": { lat: 29.2108, lng: -81.0228 },
  miami: { lat: 25.7617, lng: -80.1918 },
};
// US bbox (contiguous): lng -125 to -66, lat 24 to 50
const geoToSvg = (lat: number, lng: number, w = 800, h = 460) => {
  const x = ((lng + 125) / 59) * w;
  const y = ((50 - lat) / 26) * h;
  return { x, y };
};
const coordsForCity = (city: string) => {
  const key = normalizeCity(city);
  const c = CITY_COORDS[key];
  return c ? geoToSvg(c.lat, c.lng) : null;
};

// Simplified US outline (approximate, for styling)
const US_PATH = "M 104 132 L 170 122 L 236 110 L 292 106 L 356 108 L 418 114 L 478 118 L 540 120 L 592 126 L 634 138 L 664 158 L 682 184 L 688 212 L 684 236 L 670 256 L 652 268 L 634 274 L 614 272 L 600 282 L 608 300 L 628 316 L 638 340 L 624 362 L 598 378 L 566 388 L 528 390 L 484 380 L 438 368 L 392 358 L 344 350 L 296 342 L 248 332 L 202 320 L 158 304 L 122 282 L 96 256 L 80 226 L 76 196 L 84 168 Z";

// ===============================================================
//  TINY UI PRIMITIVES
// ===============================================================
const fmt = (n: number) => "$" + (n || 0).toLocaleString();

const CSS = `
@keyframes fadeUp { from { opacity: 0; transform: translateY(8px) } to { opacity: 1; transform: translateY(0) } }
@keyframes spin { to { transform: rotate(360deg) } }
@keyframes pulse { 0%,100% { transform: scale(1); opacity: 1 } 50% { transform: scale(1.08); opacity: 0.85 } }
html, body { width: 100%; max-width: 100%; overflow-x: hidden; overflow-x: clip; }
.display { font-family: var(--font-instrument-serif), Georgia, serif; font-weight: 400; letter-spacing: -0.5px; }
/* Keep zeros open: the previous slashed-zero glyph looked like an 8 at UI sizes. */
.mono,
.numeric-readable {
  font-family: Arial, "Helvetica Neue", Helvetica, sans-serif;
  font-variant-numeric: tabular-nums lining-nums;
  font-feature-settings: "tnum" 1, "lnum" 1, "zero" 0;
  letter-spacing: 0.01em;
}
.work-order-page-title,
.work-order-location-heading {
  font-family: Arial, "Helvetica Neue", Helvetica, sans-serif;
  font-weight: 700;
  font-variant-numeric: tabular-nums lining-nums;
  font-feature-settings: "tnum" 1, "lnum" 1, "zero" 0;
}
.work-order-reference { font-size: 16px; font-weight: 800; line-height: 1.25; }
.app-root { width: 100%; max-width: 100%; overflow-x: hidden; overflow-x: clip; }
.main-wrap { flex: 0 0 calc(100% - 232px) !important; min-width: 0; width: calc(100% - 232px); max-width: calc(100% - 232px); overflow-x: hidden; }
.content-pad { min-width: 0; overflow-x: hidden; box-sizing: border-box; }
.pull-refresh-indicator { overflow: hidden; flex: 0 0 auto; display: flex; align-items: center; justify-content: center; color: ${T.muted}; font-size: 11px; font-weight: 700; background: ${T.bg}; }
.kcard { background: ${T.surface}; border: 1px solid ${T.borderSoft}; box-shadow: 0 1px 2px rgba(31,30,28,0.03); transition: transform 140ms ease, box-shadow 140ms ease, border-color 140ms ease; }
.kcard:hover { transform: translateY(-1px); box-shadow: 0 6px 18px rgba(31,30,28,0.07); border-color: ${T.border}; }
.kcol { border-radius: 16px; border: 1px solid ${T.borderSoft}; box-shadow: 0 1px 2px rgba(31,30,28,0.02); overflow: hidden; }
.card { background: ${T.surface}; border-radius: 16px; border: 1px solid ${T.borderSoft}; box-shadow: 0 1px 2px rgba(31,30,28,0.03); }
.card-hover { transition: box-shadow 140ms ease, transform 140ms ease; }
.card-hover:hover { box-shadow: 0 8px 24px rgba(31,30,28,0.06); transform: translateY(-1px); }
.btn-primary { padding: 12px 18px; min-height: 44px; border-radius: 10px; background: ${T.ink}; color: ${T.bg}; border: none; cursor: pointer; font-weight: 600; font-size: 12px; font-family: inherit; transition: background 140ms; }
.btn-primary:hover { background: #000; }
.btn-accent { padding: 12px 18px; min-height: 44px; border-radius: 10px; background: ${T.accent}; color: #fff; border: none; cursor: pointer; font-weight: 600; font-size: 12px; font-family: inherit; transition: filter 140ms; }
.btn-accent:hover { filter: brightness(1.08); }
.btn-soft { padding: 12px 18px; min-height: 44px; border-radius: 10px; background: ${T.surface}; color: ${T.ink}; border: 1px solid ${T.border}; cursor: pointer; font-weight: 500; font-size: 12px; font-family: inherit; transition: background 140ms; }
.btn-soft:hover { background: ${T.bgWarm}; }
.btn-danger { padding: 12px 18px; min-height: 44px; border-radius: 10px; background: ${T.danger}; color: #fff; border: 1px solid ${T.danger}; cursor: pointer; font-weight: 650; font-size: 12px; font-family: inherit; transition: filter 140ms, opacity 140ms; }
.btn-danger:hover:not(:disabled) { filter: brightness(0.92); }
.btn-danger:disabled { cursor: default; opacity: 0.65; }
.sla-bar { height: 3px; border-radius: 2px; background: ${T.borderSoft}; overflow: hidden; }
.sla-fill { height: 100%; transition: width 300ms ease; }
.desktop-only-table { display: block; }
.mobile-only-cards { display: none; }
.desktop-only-header { display: block; }
.mobile-only-header { display: none; }
.desktop-only-activity-action { display: flex; }
.mobile-only-activity-actions { display: none; }
.app-toast {
  position: fixed;
  bottom: 80px;
  left: 50%;
  transform: translateX(-50%);
  max-width: min(560px, calc(100% - 32px));
  background: ${T.ink};
  color: ${T.bg};
  padding: 12px 22px;
  border-radius: 12px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  animation: fadeUp 0.25s;
  z-index: 45;
  box-shadow: 0 8px 32px rgba(31,30,28,0.3);
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: center;
  border: 1px solid rgba(250,247,242,0.1);
  box-sizing: border-box;
}
.reassign-picker,
.reassign-search-wrap,
.reassign-options,
.reassign-option,
.reassign-option-row,
.reassign-option-main {
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
}
.reassign-picker {
  overflow-x: hidden;
}
.reassign-search-wrap {
  position: relative;
  margin-bottom: 10px;
}
.reassign-search {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
.reassign-options {
  display: grid;
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 2px;
}
.reassign-option {
  width: 100%;
  text-align: left;
}
.reassign-option-row {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  align-items: center;
}
.reassign-option-main {
  flex: 1;
}
@media(max-width: 1200px) {
  :root {
    --mobile-bottom-nav-space: calc(120px + env(safe-area-inset-bottom, 0px));
  }
  html,
  body {
    height: 100%;
    overflow-x: hidden;
    overflow-x: clip;
    max-width: 100%;
  }
  .app-root {
    height: 100vh !important;
    height: 100dvh !important;
    min-height: 100vh !important;
    min-height: 100dvh !important;
    overflow: hidden !important;
  }
  .desktop-sidebar { display: none !important; }
  .mobile-bottom-nav { display: flex !important; }
  .app-toast {
    left: 12px;
    right: 12px;
    bottom: calc(var(--mobile-bottom-nav-space) - 24px);
    transform: none;
    width: auto;
    max-width: none;
    padding: 12px 14px;
    border-radius: 14px;
    font-size: 12px;
    text-align: left;
  }
  .main-wrap {
    flex: 0 0 100% !important;
    margin-left: 0 !important;
    width: 100% !important;
    max-width: 100% !important;
    height: 100vh !important;
    height: 100dvh !important;
    min-height: 0 !important;
    overflow: hidden !important;
  }
  .topbar-shell { flex: 0 0 auto; padding: 0 !important; display: block !important; }
  .desktop-only-header { display: none !important; }
  .mobile-only-header { display: block !important; }
  .mobile-header-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px 0 16px;
  }
  .mobile-header-title {
    flex: 1;
    text-align: center;
  }
  .mobile-header-actions {
    display: flex;
    gap: 10px;
    padding: 10px 16px 12px 16px;
  }
  .mobile-header-actions button {
    flex: 1;
    min-width: 0;
    min-height: 44px;
    border-radius: 10px;
  }
  .mobile-drawer-panel { display: flex !important; }
  .content-pad {
    flex: 1 1 auto !important;
    min-height: 0 !important;
    overflow-y: auto !important;
    overflow-x: hidden !important;
    overscroll-behavior-y: contain;
    -webkit-overflow-scrolling: touch;
    touch-action: pan-y pinch-zoom;
    max-width: 100% !important;
    padding-bottom: var(--mobile-bottom-nav-space) !important;
    box-sizing: border-box !important;
  }
  .mobile-footer-spacer {
    display: block !important;
    height: var(--mobile-bottom-nav-space);
    flex-shrink: 0;
  }
  .card,
  .kcard,
  .kcol {
    min-width: 0 !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
  }
  .kanban-card-head {
    align-items: flex-start !important;
    flex-direction: column !important;
    gap: 7px !important;
  }
  .kanban-card-id-row {
    min-width: 0 !important;
    max-width: 100% !important;
    flex-wrap: wrap !important;
  }
  .kanban-card-flags {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
    justify-content: flex-start !important;
  }
  .kanban-card-status {
    max-width: 100% !important;
    box-sizing: border-box !important;
    white-space: normal !important;
    overflow-wrap: anywhere !important;
    line-height: 1.2 !important;
    text-align: left !important;
  }
  .stats-grid { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; gap: 10px !important; width: 100% !important; max-width: 100% !important; }
  .kanban-active { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; max-width: 100% !important; overflow-x: hidden !important; }
  .kanban-closing { grid-template-columns: minmax(0, 1fr) !important; max-width: 100% !important; overflow-x: hidden !important; }
  .detail-two-col { grid-template-columns: 1fr !important; }
  .detail-two-col,
  .detail-two-col > *,
  .detail-two-col .card {
    min-width: 0 !important;
    max-width: 100% !important;
    width: 100% !important;
    box-sizing: border-box !important;
  }
  .detail-fields { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
  .wo-date-grid { grid-template-columns: 1fr !important; }
  .billing-form-grid,
  .billing-summary-grid,
  .parts-alert-settings-grid {
    grid-template-columns: 1fr !important;
  }
  .billing-work-order-grid > * {
    min-width: 0 !important;
  }
  .billing-work-order-search {
    grid-column: 1 / -1;
  }
  .billing-source-metrics {
    grid-template-columns: 1fr !important;
  }
  .billing-line-head {
    display: none !important;
  }
  .billing-line-row {
    grid-template-columns: 1fr !important;
    gap: 8px !important;
    padding: 12px !important;
  }
  .billing-status-tabs {
    width: 100% !important;
    justify-content: center !important;
    row-gap: 0 !important;
  }
  .billing-status-tabs .billing-status-tab {
    flex: 0 0 33.333% !important;
    max-width: 33.333% !important;
    min-width: 0 !important;
    text-align: center !important;
    padding-left: 6px !important;
    padding-right: 6px !important;
  }
  .billing-create-button {
    margin-left: auto !important;
    margin-right: auto !important;
  }
  .billing-ready-row {
    grid-template-columns: minmax(0, 1fr) auto !important;
  }
  .billing-ready-row > span:nth-of-type(3) {
    grid-column: 1 / -1;
    white-space: normal !important;
  }
  .detail-fields > * {
    min-width: 0 !important;
  }
  .detail-fields div {
    overflow-wrap: anywhere;
  }
  .contractors-grid { grid-template-columns: 1fr !important; }
  .address-book-row { grid-template-columns: 38px minmax(0, 1fr) !important; }
  .address-book-contact { grid-column: 2; }
  .capital-grid { grid-template-columns: 1fr !important; }
  .table-scroll { overflow-x: auto; }
  .desktop-only-table { display: none !important; }
  .mobile-only-cards { display: block !important; }
  .mobile-only-cards.mobile-drawer-panel { display: flex !important; }
  .invoice-header-grid {
    grid-template-columns: 1fr !important;
    gap: 16px !important;
  }
  .invoice-detail-container {
    padding: 14px !important;
    border-radius: 12px !important;
  }
  .invoice-top-header {
    display: flex !important;
    flex-direction: row !important;
    justify-content: space-between !important;
    align-items: flex-start !important;
    gap: 8px !important;
    padding: 0 !important;
  }
  .invoice-top-header-left {
    flex: 1 1 0 !important;
    min-width: 0 !important;
    max-width: 100% !important;
    overflow-wrap: anywhere;
  }
  .invoice-top-header-right {
    flex: 1 1 0 !important;
    min-width: 0 !important;
    text-align: right !important;
    font-size: 10px !important;
    line-height: 1.5 !important;
    word-break: break-word !important;
    overflow-wrap: break-word !important;
  }
  .invoice-title-text {
    font-size: 28px !important;
  }
  .invoice-top-header-right .invoice-company-name {
    font-size: 12px !important;
    font-weight: 600 !important;
  }
  .invoice-top-header-right .invoice-company-legal,
  .invoice-top-header-right .invoice-company-details {
    font-size: 10px !important;
    color: ${T.muted} !important;
  }
  .invoice-meta-grid {
    display: grid !important;
    grid-template-columns: auto 1fr !important;
    gap: 6px 16px !important;
    font-size: 12px !important;
  }
  .invoice-action-bar {
    flex-wrap: wrap !important;
    gap: 8px !important;
    padding: 12px 16px !important;
    align-items: stretch !important;
    justify-content: flex-start !important;
    width: 100% !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
  }
  .invoice-action-bar .invoice-back-button {
    flex: 0 0 auto !important;
    min-width: 0 !important;
    min-height: 36px !important;
    width: auto !important;
    justify-content: flex-start !important;
  }
  .invoice-action-buttons {
    display: grid !important;
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    gap: 8px !important;
    width: 100% !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
  }
  .invoice-action-bar button,
  .invoice-action-bar a {
    flex: 1 !important;
    min-width: 0 !important;
    justify-content: center !important;
    min-height: 44px !important;
    box-sizing: border-box !important;
    white-space: normal !important;
    text-align: center !important;
  }
  .invoice-action-buttons button,
  .invoice-action-buttons a {
    width: 100% !important;
    padding-left: 10px !important;
    padding-right: 10px !important;
  }
  .wo-invoice-list {
    overflow: visible !important;
  }
  .contractor-invoice-cta {
    align-items: stretch !important;
    flex-direction: column !important;
  }
  .contractor-invoice-cta-button {
    min-height: 48px !important;
    width: 100% !important;
    justify-content: center !important;
    white-space: normal !important;
    text-align: center !important;
  }
  .wo-invoice-list-header {
    align-items: flex-start !important;
    gap: 10px !important;
    flex-wrap: wrap !important;
  }
  .wo-invoice-list-header .wo-invoice-action {
    min-height: 40px !important;
    padding: 10px 12px !important;
    font-size: 12px !important;
  }
  .wo-invoice-row {
    align-items: flex-start !important;
    flex-wrap: wrap !important;
    gap: 10px !important;
    padding: 14px !important;
  }
  .wo-invoice-row-main {
    flex: 1 1 auto !important;
    width: auto !important;
  }
  .wo-invoice-actions {
    display: none !important;
  }
  .wo-invoice-mobile-actions {
    display: flex !important;
    flex: 1 0 100% !important;
    align-items: stretch !important;
    gap: 8px !important;
    width: 100% !important;
  }
  .wo-invoice-mobile-primary-action {
    flex: 1 1 120px !important;
    min-height: 44px !important;
    justify-content: center !important;
    white-space: normal !important;
    text-align: center !important;
  }
  .invoice-totals-section {
    margin-top: 16px !important;
    padding-top: 16px !important;
    border-top: 2px solid ${T.borderSoft} !important;
  }
  .filter-bar {
    flex-direction: column;
  }
  .filter-bar input,
  .filter-bar select,
  .filter-bar .pretty-select,
  .filter-bar .filter-date-field {
    width: 100% !important;
    box-sizing: border-box;
  }
  .work-order-pagination {
    justify-content: center !important;
    text-align: center !important;
  }
  .work-order-pagination > div {
    justify-content: center !important;
  }
  .work-order-pagination .btn-soft:not(:disabled):focus,
  .work-order-pagination .btn-soft:not(:disabled):active {
    background: ${T.surface} !important;
    color: ${T.ink} !important;
    opacity: 1 !important;
  }
  .mobile-tabs {
    overflow-x: auto !important;
    overflow-y: hidden !important;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    margin-left: 0;
    margin-right: 0;
    padding: 0;
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
  }
  .mobile-tabs::-webkit-scrollbar {
    display: none;
  }
  .mobile-tabs button {
    flex: 0 0 auto;
    min-height: 44px;
    padding: 10px 14px !important;
    white-space: nowrap;
  }
  .mobile-tabs.invoice-tabs {
    display: flex !important;
    flex-wrap: wrap !important;
    justify-content: center !important;
    overflow-x: hidden !important;
    gap: 0 !important;
  }
  .mobile-tabs.invoice-tabs button {
    flex: 0 0 25% !important;
    max-width: 25% !important;
    min-width: 0 !important;
    width: 100% !important;
    min-height: 42px !important;
    padding: 9px 2px !important;
    font-size: 10px !important;
    line-height: 1.2 !important;
    overflow: hidden !important;
    text-overflow: ellipsis !important;
    border-left: none !important;
    border-right: none !important;
    border-top: none !important;
    border-radius: 0 !important;
    margin-bottom: -2px !important;
  }
  .mobile-tabs.invoice-tabs .tab-full-label {
    display: inline !important;
  }
  .mobile-tabs.invoice-tabs .tab-short-label {
    display: none !important;
  }
  .mobile-tabs .tab-full-label {
    display: none !important;
  }
  .mobile-tabs .tab-short-label {
    display: inline !important;
  }
  .mobile-alert {
    align-items: flex-start !important;
    padding: 12px 14px !important;
    gap: 10px !important;
  }
  .mobile-alert-icon {
    width: 36px !important;
    height: 36px !important;
    flex-shrink: 0;
  }
  .mobile-alert-body {
    min-width: 0;
    flex: 1;
  }
  .mobile-card {
    padding: 14px !important;
    border-radius: 12px !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
  }
  .mobile-card-top {
    align-items: flex-start !important;
    gap: 8px !important;
  }
  .mobile-card-badges {
    flex-wrap: wrap;
    justify-content: flex-end;
    min-width: 0;
  }
  .mobile-card-title,
  .mobile-card-meta {
    overflow-wrap: anywhere;
  }
  .mobile-card-summary {
    white-space: normal !important;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .mobile-card-footer {
    gap: 8px !important;
  }
  .mobile-card-grid-2 {
    grid-template-columns: 1fr !important;
    gap: 10px !important;
  }
  .desktop-only-activity-action { display: none !important; }
  .mobile-only-activity-actions {
    display: flex !important;
    flex-wrap: nowrap !important;
    width: 100%;
  }
  .mobile-only-activity-actions button {
    flex: 1 1 0 !important;
    min-width: 0 !important;
    justify-content: center !important;
  }
  .topbar-title { font-size: 22px !important; }
  .content-pad { padding: 16px !important; }
  .modal-inner { width: 100% !important; padding: 18px !important; max-height: 85vh !important; max-height: calc(100dvh - 24px) !important; }
  .modal-form-row { grid-template-columns: 1fr !important; }
  .stat-value { font-size: 28px !important; }
  .stats-grid .stat-hero { grid-column: 1 / -1 !important; }
  /* ── Mobile form usability (375px baseline) ──────────────────────────
     16px font on every field kills iOS focus auto-zoom (the layout jump
     that reads as "taps don't register"); 44px min targets per HIG. */
  input, select, textarea { font-size: 16px !important; }
  .modal-overlay { align-items: center !important; justify-content: center !important; padding: 12px !important; }
  .modal-inner input:not([type="file"]), .modal-inner select { min-height: 44px; }
  .modal-inner textarea { min-height: 48px; }
  .modal-close { width: 44px !important; height: 44px !important; }
  .reassign-copy {
    line-height: 1.55 !important;
  }
  .reassign-picker,
  .reassign-search-wrap,
  .reassign-options,
  .reassign-option {
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    box-sizing: border-box !important;
  }
  .reassign-search {
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0 !important;
    box-sizing: border-box !important;
    font-size: 16px !important;
  }
  .reassign-option-row {
    gap: 8px !important;
    min-width: 0 !important;
    max-width: 100% !important;
  }
  .reassign-option-main {
    min-width: 0 !important;
    flex: 1 1 auto !important;
  }
  .reassign-actions {
    justify-content: stretch !important;
  }
  .reassign-actions button {
    flex: 1;
    justify-content: center;
  }
  /* Invoice line items: the desktop 7-column row can't fit at 375px —
     re-flow each line as a stacked card. Desktop grid is untouched. */
  .inv-line-head { display: none !important; }
  .inv-line-row { grid-template-columns: repeat(6, 1fr) !important; gap: 8px !important; padding: 14px 12px !important; }
  .inv-line-row .inv-num { grid-column: 1; align-self: center; padding-top: 0 !important; }
  .inv-line-row select,
  .inv-line-row .pretty-select { grid-column: 2 / 6; }
  .inv-line-row .inv-line-remove { grid-row: 1; grid-column: 6; justify-self: end; align-self: center; width: 44px !important; height: 44px !important; font-size: 22px !important; padding: 0 !important; }
  .inv-line-row textarea { grid-column: 1 / -1; min-height: 64px; }
  .inv-line-row .inv-mlabel { display: block !important; grid-column: span 2; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; color: #9A958D; margin-bottom: -4px; align-self: end; }
  .inv-line-row input { grid-column: span 2; }
  .inv-line-row .inv-amount { grid-column: span 2; text-align: right; padding-top: 0 !important; align-self: center; font-size: 14px !important; }
  .inv-totals-row { grid-template-columns: 1fr !important; }
  .inv-add-btns button { min-height: 44px; padding: 10px 14px !important; font-size: 13px !important; }
}
@media(max-width: 480px) {
  .kanban-active {
    grid-template-columns: 1fr !important;
  }
  .kanban-closing {
    grid-template-columns: 1fr !important;
  }
  .stats-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  }
  .modal-inner {
    width: 100% !important;
    padding: 16px !important;
    max-height: 92vh !important;
    border-radius: 16px !important;
  }
}
@media(max-width: 360px) {
  :root {
    --mobile-bottom-nav-space: calc(112px + env(safe-area-inset-bottom, 0px));
  }
  .content-pad {
    padding: 12px !important;
  }
  .mobile-header-top {
    padding: 10px 12px 0 12px;
  }
  .mobile-header-title .display {
    font-size: 19px !important;
  }
  .mobile-header-title div:last-child {
    font-size: 10px !important;
  }
  .mobile-header-actions {
    padding: 10px 12px 12px 12px;
    gap: 8px;
  }
  .mobile-header-actions button {
    padding-left: 8px !important;
    padding-right: 8px !important;
    font-size: 11px !important;
  }
  .stats-grid,
  .detail-fields,
  .mobile-card-grid-2 {
    grid-template-columns: 1fr !important;
  }
  .mobile-card {
    padding: 12px !important;
  }
  .mobile-card-top,
  .mobile-card-footer {
    flex-direction: column !important;
    align-items: flex-start !important;
  }
  .mobile-card-badges {
    justify-content: flex-start;
  }
  .mobile-bottom-nav {
    padding-left: 4px !important;
    padding-right: 4px !important;
  }
  .mobile-bottom-nav button {
    min-width: 0;
    padding-left: 0 !important;
    padding-right: 0 !important;
  }
  .mobile-bottom-nav span {
    font-size: 8px !important;
  }
  .app-toast {
    left: 10px;
    right: 10px;
    bottom: calc(var(--mobile-bottom-nav-space) - 18px);
    padding: 11px 12px;
    font-size: 11px;
  }
  .mobile-only-activity-actions {
    gap: 6px !important;
  }
  .mobile-only-activity-actions button {
    padding-left: 8px !important;
    padding-right: 8px !important;
    font-size: 11px !important;
  }
  .invoice-action-buttons {
    grid-template-columns: 1fr !important;
  }
  .mobile-tabs {
    display: grid !important;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    overflow-x: hidden !important;
    gap: 0 !important;
    width: 100% !important;
    max-width: 100% !important;
  }
  .mobile-tabs button {
    min-width: 0 !important;
    width: 100% !important;
    padding: 9px 2px !important;
    font-size: 10px !important;
    white-space: nowrap !important;
    overflow: hidden !important;
    text-overflow: ellipsis !important;
  }
  .mobile-tabs.invoice-tabs {
    display: flex !important;
    flex-wrap: wrap !important;
    justify-content: center !important;
  }
  .mobile-tabs.invoice-tabs button {
    padding-left: 2px !important;
    padding-right: 2px !important;
    font-size: 10px !important;
  }
  .reassign-option {
    padding: 11px 12px !important;
  }
  .reassign-actions {
    gap: 6px !important;
  }
  .reassign-actions button {
    padding-left: 10px !important;
    padding-right: 10px !important;
  }
}
@media(min-width: 769px) and (max-width: 1200px) {
  :root {
    --mobile-bottom-nav-space: calc(104px + env(safe-area-inset-bottom, 0px));
  }
  .content-pad {
    padding: 24px !important;
  }
  .mobile-header-top {
    padding: 16px 24px 0 24px;
  }
  .mobile-header-actions {
    justify-content: flex-end;
    padding: 12px 24px 16px 24px;
  }
  .mobile-header-actions button {
    flex: 0 1 220px !important;
  }
  .responsive-card-grid {
    display: grid !important;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .responsive-card-grid > * {
    min-width: 0;
    margin-bottom: 0 !important;
  }
  .responsive-grid-empty {
    grid-column: 1 / -1;
  }
  .filter-bar {
    display: grid !important;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }
  .contractors-grid,
  .capital-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  }
  .kanban-closing {
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  }
  .modal-inner {
    width: min(92vw, 900px) !important;
    padding: 22px !important;
  }
  .modal-form-row,
  .billing-form-grid,
  .billing-summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  }
  .billing-source-metrics {
    grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
  }
  .wo-date-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
  }
  .mobile-card-grid-2 {
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  }
}
@media(min-width: 1000px) and (max-width: 1200px) {
  .detail-two-col {
    grid-template-columns: minmax(0, 1fr) 300px !important;
  }
}
@media(min-width: 1201px) { .mobile-bottom-nav { display: none !important; } }
@media(prefers-reduced-motion: reduce) { .p1-button-spinner { animation: none !important; } }
`;


// ===============================================================
//  MAIN
// ===============================================================
const EMPTY_EDIT_WO = { priority: "", store: "", city: "", addr: "", lineOfService: "", businessService: "", category: "", subCategory: "", afm: "", afmEmail: "", summary: "", description: "" };

function PortalApplication({ currentUser, initialPage, refreshCurrentProfile, authLogout }: {
  currentUser: PortalAuthProfile;
  initialPage: string;
  refreshCurrentProfile: () => Promise<boolean>;
  authLogout: () => Promise<void>;
}) {
  const [initialInvoiceRoute] = useState(() => typeof window === "undefined"
    ? null : invoiceDetailRouteFromUrl(window.location.href, currentUser));
  const [page, setPage] = useState(initialInvoiceRoute ? "invoices" : initialPage);
  const [selectedWO, setSelectedWO] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filterC, setFilterC] = useState("all");
  const [filterP, setFilterP] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const [workOrderStoreView, setWorkOrderStoreView] = useState<{
    requestId: number;
    storeNumber: string;
  } | null>(null);
  const workOrderStoreViewSequenceRef = useRef(0);
  const workOrderCreationAttempts = useRef(new Map<string, ReturnType<typeof createWorkOrderCreationAttempt>>());
  const [invTab, setInvTab] = useState("all");
  const [selectedBillingInvoice, setSelectedBillingInvoice] = useState<string | null>(null);
  const billingDeleteAttempts = useRef(new Map<string, ReturnType<typeof createStaffFinancialAttempt>>());
  const [workflowReturn, setWorkflowReturn] = useState<{
    workOrderId: string;
    page: string;
  } | null>(null);
  const [staffWorkFilter, setStaffWorkFilter] = useState<StaffWorkFilter>("all");
  const [staffWorkBusyId, setStaffWorkBusyId] = useState<string | null>(null);
  const [workOrderReturnPage, setWorkOrderReturnPage] = useState<string | null>(null);
  const [attachmentTarget, setAttachmentTarget] = useState<string | null>(null);
  const [focusedBilling, setFocusedBilling] = useState(false);
  const [billingDraftToEdit, setBillingDraftToEdit] = useState<any>(null);
  const [billingSourceToStart, setBillingSourceToStart] = useState<string | null>(null);
  const [billingWorkOrderToStart, setBillingWorkOrderToStart] = useState<string | null>(null);
  const [billingCalculatorHost, setBillingCalculatorHost] = useState<HTMLDivElement | null>(null);
  const [billingProfitValues, setBillingProfitValues] = useState<{ context: string; cost: number | null; sell: number } | null>(null);
  const [billingPageCalculatorHost, setBillingPageCalculatorHost] = useState<HTMLDivElement | null>(null);
  // History (closed-job archive) filters
  const [histSearch, setHistSearch] = useState("");
  const [histContractor, setHistContractor] = useState("all");
  const [histReso, setHistReso] = useState("all");
  const [histFrom, setHistFrom] = useState("");
  const [histTo, setHistTo] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const fire = useCallback((msg: string) => { setToast(msg); setTimeout(() => setToast(null), 2800); }, []);
  const [aiEnhancing, setAiEnhancing] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [modal, setModal] = useState<string | null>(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [reopenTarget, setReopenTarget] = useState<ReopenTarget | null>(null);
  const [reopenMode, setReopenMode] = useState<WorkOrderReopenMode | "">("");
  const [reopenReason, setReopenReason] = useState("");
  const [reopenError, setReopenError] = useState("");
  const [logoutLoading, setLogoutLoading] = useState(false);
  const [logoutConfirmation, setLogoutConfirmation] = useState(false);
  const [administrativeTransferDirty, setAdministrativeTransferDirty] = useState(false);
  const shellFormSession = useRef<string | null>(null);
  const shellFormBaseline = useRef("");
  const [followUpCloseSnapshot, setFollowUpCloseSnapshot] = useState<{
    id: string; workflowCycle: number; contractorAssignmentVersion: number; updatedAt: string | null;
  } | null>(null);
  const [reassignTarget, setReassignTarget] = useState<string>("");
  const [rejectWorkOrderReason, setRejectWorkOrderReason] = useState("");
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const pullStartYRef = useRef<number | null>(null);
  const pullEligibleRef = useRef(false);
  const pullDistanceRef = useRef(0);
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshInFlightRef = useRef(false);
  const portalHistoryInitializedRef = useRef(false);
  const applyingPortalHistoryRef = useRef(false);
  const portalHistoryDepthRef = useRef(0);
  const lastPortalViewKeyRef = useRef<string | null>(null);
  const scrollPersistTimerRef = useRef<number | null>(null);
  const latestScrollTopRef = useRef(0);
  const [activityMenuId, setActivityMenuId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ woId: string; activityId: string } | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [noteText, setNoteText] = useState("");
  const [imageErrors, setImageErrors] = useState<Record<string, boolean>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerPanelRef = useRef<HTMLDivElement | null>(null);
  const drawerOpenButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeMobileDrawer = useCallback((restoreFocus = true) => {
    setDrawerOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => drawerOpenButtonRef.current?.focus({ preventScroll: true }));
    }
  }, []);
  useEffect(() => {
    if (!drawerOpen) return;
    const bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => drawerCloseButtonRef.current?.focus({ preventScroll: true }));
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMobileDrawer();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = Array.from(drawerPanelRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ) || []).filter(control => !control.closest('[inert], [hidden], [aria-hidden="true"]'));
      if (!controls.length) { event.preventDefault(); drawerPanelRef.current?.focus({ preventScroll: true }); return; }
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus({ preventScroll: true }); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus({ preventScroll: true }); }
    };
    const closeAfterDesktopResize = () => {
      if (window.innerWidth > 1200) closeMobileDrawer(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", closeAfterDesktopResize);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", closeAfterDesktopResize);
      document.body.style.overflow = bodyOverflow;
    };
  }, [closeMobileDrawer, drawerOpen]);
  const updatePullDistance = useCallback((distance: number) => {
    pullDistanceRef.current = distance;
    setPullDistance(distance);
  }, []);
  const handlePullStart = useCallback((event: any) => {
    if (event.touches?.length !== 1) return;
    const contentAtTop = (contentScrollRef.current?.scrollTop || 0) <= 0;
    const windowAtTop = typeof window === "undefined" || window.scrollY <= 0;
    pullEligibleRef.current = contentAtTop && windowAtTop;
    pullStartYRef.current = pullEligibleRef.current
      ? event.touches[0].clientY
      : null;
  }, []);
  const handlePullMove = useCallback((event: any) => {
    if (!pullEligibleRef.current || pullStartYRef.current == null) return;
    const delta = event.touches?.[0]?.clientY - pullStartYRef.current;
    if (!Number.isFinite(delta) || delta <= 0) {
      updatePullDistance(0);
      return;
    }
    updatePullDistance(Math.min(88, delta * 0.45));
  }, [updatePullDistance]);
  const persistPortalScrollState = useCallback((scrollTop: number) => {
    if (typeof window === "undefined") return;
    const state = window.history.state;
    if (!portalViewFromHistoryState(state)) return;
    writePortalHistoryStateSafely(
      window.history,
      "replaceState",
      {
        ...state,
        p1PortalScrollTop: Number.isFinite(scrollTop) ? scrollTop : 0,
      },
      window.location.href,
    );
  }, []);
  const schedulePortalScrollPersistence = useCallback((scrollTop: number) => {
    if (typeof window === "undefined") return;
    latestScrollTopRef.current = Number.isFinite(scrollTop) ? scrollTop : 0;
    if (scrollPersistTimerRef.current != null) {
      window.clearTimeout(scrollPersistTimerRef.current);
    }
    // Persist once scrolling settles. Writing on every scroll frame can exceed
    // Mobile Safari's History API quota and crash the active route.
    scrollPersistTimerRef.current = window.setTimeout(() => {
      scrollPersistTimerRef.current = null;
      persistPortalScrollState(latestScrollTopRef.current);
    }, 500);
  }, [persistPortalScrollState]);
  const flushPortalScrollPersistence = useCallback(() => {
    if (typeof window === "undefined") return;
    if (scrollPersistTimerRef.current != null) {
      window.clearTimeout(scrollPersistTimerRef.current);
      scrollPersistTimerRef.current = null;
    }
    persistPortalScrollState(latestScrollTopRef.current);
  }, [persistPortalScrollState]);
  const [startDateInput, setStartDateInput] = useState(() => dateTimeInputPartsInTimeZone().date);
  const [startTimeInput, setStartTimeInput] = useState(() => dateTimeInputPartsInTimeZone().time);
  const [pauseDateInput, setPauseDateInput] = useState(() => dateTimeInputPartsInTimeZone().date);
  const [pauseTimeInput, setPauseTimeInput] = useState(() => dateTimeInputPartsInTimeZone().time);
  const [closeDateInput, setCloseDateInput] = useState(() => dateTimeInputPartsInTimeZone().date);
  const [closeTimeInput, setCloseTimeInput] = useState(() => dateTimeInputPartsInTimeZone().time);
  const [etaDateInput, setEtaDateInput] = useState(() => dateTimeInputPartsInTimeZone().date);
  const [etaTimeInput, setEtaTimeInput] = useState("14:00");
  // Staff "Edit work order" form. One object mirroring the editable fields;
  // populated from woData when the modal opens, diffed on save.
  const [editWoForm, setEditWoForm] = useState<any>(EMPTY_EDIT_WO);
  const [startNotesInput, setStartNotesInput] = useState("");
  const [startWorkError, setStartWorkError] = useState("");
  const [pauseReasonInput, setPauseReasonInput] = useState("");
  const [pauseWorkError, setPauseWorkError] = useState("");
  const [closeCompleteError, setCloseCompleteError] = useState("");
  const [partDescInput, setPartDescInput] = useState("");
  const [partNumInput, setPartNumInput] = useState("");
  const [partEtaInput, setPartEtaInput] = useState("");
  // Repeatable parts grid for the pause modal (one row per part). Each row
  // becomes a wo_parts insert when the contractor confirms the pause.
  const [pausePartsList, setPausePartsList] = useState<{ uiId: string; description: string; partNumber: string; qty: number; expectedReturnDate: string }[]>([]);
  const [pauseNotesInput, setPauseNotesInput] = useState("");
  const [assetMakeInput, setAssetMakeInput] = useState("");
  const [assetModelInput, setAssetModelInput] = useState("");
  const [assetSerialInput, setAssetSerialInput] = useState("");
  const [assetYearInput, setAssetYearInput] = useState("");
  const [resolutionInput, setResolutionInput] = useState("");
  const [resolutionNotesInput, setResolutionNotesInput] = useState("");
  const [invoices, setInvoices] = useState<any[]>([]);
  const isAuthenticated = currentUser.active === true;
  const isVaCoordinator = currentUser?.role === VA_COORDINATOR_ROLE;
  const isManager = currentUser?.role === "manager" || currentUser?.role === "dispatcher" || currentUser?.role === "back_office";
  const invoiceController = isInvoiceController(currentUser);
  const notesSeenInFlight = useRef(new Map<string, Promise<string | null>>());
  const notesSeenVersions = useRef(new Map<string, string>());
  const staffReadInFlight = useRef(new Set<string>());
  const qc = useQueryClient();
  const awaitCurrentWorkOrderVersion = useCallback(async (workOrderId: string, fallback: string | null | undefined) => {
    const pendingRead = notesSeenInFlight.current.get(workOrderId);
    const acknowledgedVersion = pendingRead
      ? await pendingRead
      : notesSeenVersions.current.get(workOrderId);
    if (!acknowledgedVersion) return fallback || null;
    if (!fallback) return acknowledgedVersion;
    return new Date(acknowledgedVersion).getTime() > new Date(fallback).getTime()
      ? acknowledgedVersion
      : fallback;
  }, []);
  const refreshVisiblePortal = usePortalRealtime(currentUser, refreshCurrentProfile);
  const refreshBillingMutation = useCallback((invoiceId?: string, workOrderId?: string, closesWork = false) => {
    if (!currentUser) return Promise.resolve();
    return invalidatePortalPlan(qc, currentUser, { refreshIdentity: false, targets: [
      { family: "billing_pages" }, { family: "billing_counts" }, { family: "billing_detail", id: invoiceId },
      { family: "invoice_pages" }, { family: "invoice_counts" }, { family: "navigation" },
      ...(workOrderId ? [{ family: "work_detail" as const, id: workOrderId }, { family: "work_children" as const, id: workOrderId }] : []),
      ...(closesWork ? [{ family: "work_pages" as const }, { family: "work_counts" as const }] : []),
    ] }, isPortalVisible());
  }, [currentUser, qc]);
  const refreshPortal = useCallback(async () => {
    if (typeof window === "undefined" || !shouldRefreshPortal({
      authenticated: isAuthenticated,
      visible: document.visibilityState === "visible",
      online: navigator.onLine,
      busy: refreshInFlightRef.current,
    })) return;

    // Visibility, online, interval, manual, and pull-to-refresh events can
    // arrive in the same browser tick. A ref closes that gap before React has
    // time to publish the loading state, keeping refresh strictly single-flight.
    refreshInFlightRef.current = true;
    setIsRefreshing(true);
    try {
      // Refetch mounted read models in place. Local form state, pagination,
      // navigation history, and scroll position are intentionally untouched.
      await refreshVisiblePortal();
    } finally {
      refreshInFlightRef.current = false;
      setIsRefreshing(false);
    }
  }, [isAuthenticated, refreshVisiblePortal]);
  const handlePullEnd = useCallback(() => {
    const shouldRefresh = pullDistanceRef.current >= 64;
    pullEligibleRef.current = false;
    pullStartYRef.current = null;
    updatePullDistance(0);
    if (shouldRefresh) void refreshPortal();
  }, [refreshPortal, updatePullDistance]);

  const { data: navigationSummary } = usePortalNavigationSummaryQuery(isAuthenticated && !invoiceController && !isVaCoordinator, currentUser);
  const selectedWorkOrderVisible = selectedWorkOrderReadVisible(page, modal);
  const selectedWorkOrderDetailShown = selectedWorkOrderDetailVisible(page);
  const selectedWorkOrderBeingRead = usePortalVisibility() && selectedWorkOrderDetailShown;
  const vaCoordinatorActor = {
    id: currentUser.id,
    active: isVaCoordinator && currentUser.active === true,
  };
  const vaWorkOrderQuery = useVaCoordinatorWorkOrder(
    vaCoordinatorActor,
    isVaCoordinator && selectedWorkOrderVisible && selectedWO ? selectedWO : null,
  );
  const vaTechnicianNotesQuery = useVaCoordinatorTechnicianNotes(
    vaCoordinatorActor,
    isVaCoordinator && selectedWorkOrderDetailShown && selectedWO ? selectedWO : null,
  );
  const vaAttachmentsQuery = useVaCoordinatorAttachments(
    vaCoordinatorActor,
    isVaCoordinator && selectedWorkOrderDetailShown && selectedWO ? selectedWO : null,
  );
  const markVaNoteCopiedToSevenEleven = useVaCoordinatorNoteTransfer({
    actor: vaCoordinatorActor,
    workOrderId: selectedWO,
    notes: vaTechnicianNotesQuery.data,
    notify: fire,
  });
  const vaSevenElevenUpdate = useVaCoordinatorSevenElevenUpdate({
    actor: vaCoordinatorActor,
    workOrderId: selectedWO,
    notify: fire,
  });
  const selectedWorkOrderQuery = useWorkOrderByIdQuery(
    selectedWO,
    !isVaCoordinator && isAuthenticated && selectedWorkOrderVisible && Boolean(selectedWO),
    currentUser,
  );
  const selectedWorkOrderLookup = useMemo(() => isVaCoordinator && vaWorkOrderQuery.data
    ? mapVaCoordinatorWorkOrderToPortalModel(vaWorkOrderQuery.data)
    : selectedWorkOrderQuery.data,
  [isVaCoordinator, vaWorkOrderQuery.data, selectedWorkOrderQuery.data]);
  const selectedWorkOrderFailure = (isVaCoordinator ? vaWorkOrderQuery.error : selectedWorkOrderQuery.error)
    ? normalizeUnknownError(isVaCoordinator ? vaWorkOrderQuery.error : selectedWorkOrderQuery.error)
    : null;
  const selectedWorkOrderError = selectedWorkOrderFailure?.message || "";
  const selectedWorkOrderErrorCode = selectedWorkOrderFailure?.code;
  const selectedWorkOrderIsLoading = isVaCoordinator ? vaWorkOrderQuery.isLoading : selectedWorkOrderQuery.isLoading;
  const selectedWorkOrderIsError = isVaCoordinator ? vaWorkOrderQuery.isError : selectedWorkOrderQuery.isError;
  const selectedWorkOrderIsFetching = isVaCoordinator ? vaWorkOrderQuery.isFetching : selectedWorkOrderQuery.isFetching;
  const refetchSelectedWorkOrder = isVaCoordinator ? vaWorkOrderQuery.refetch : selectedWorkOrderQuery.refetch;
  useEffect(() => {
    if (!selectedWorkOrderError || !selectedWO) return;
    void reportClientFailure({
      source: "selected-work-order-query",
      code: selectedWorkOrderErrorCode,
      message: selectedWorkOrderError,
      portalView: page,
    });
  }, [page, selectedWO, selectedWorkOrderError, selectedWorkOrderErrorCode]);
  const shellWorkOrdersData = useMemo(() => {
    return selectedWorkOrderLookup ? [selectedWorkOrderLookup] : [];
  }, [selectedWorkOrderLookup]);
  const selectedWorkOrderBase = selectedWorkOrderLookup || null;
  const workOrderDetailsQuery = useWorkOrderDetailsQuery(
    selectedWorkOrderBase,
    !isVaCoordinator && isAuthenticated && selectedWorkOrderVisible && Boolean(selectedWO),
    currentUser,
    { countEnabled: selectedWorkOrderDetailShown },
  );
  const selectedWorkOrderDetails = useMemo(() => isVaCoordinator
    ? mapVaCoordinatorDetailsToPortalModel(vaTechnicianNotesQuery.data || [], vaAttachmentsQuery.data || [])
    : workOrderDetailsQuery.data,
  [isVaCoordinator, vaTechnicianNotesQuery.data, vaAttachmentsQuery.data, workOrderDetailsQuery.data]);
  const woParts: any[] = [];
  const selectedDirectoryIds = selectedWorkOrderBase as unknown as { contractor?: string; staffTodo?: { ownerId?: string } } | null;
  const shellLabels = useDirectoryLabels([selectedDirectoryIds?.contractor, selectedDirectoryIds?.staffTodo?.ownerId], !isVaCoordinator && isAuthenticated && selectedWorkOrderVisible && Boolean(selectedWO), currentUser);
  const { workOrders, setWorkOrders,
    loadingStates,
    patchLocalWO, localActivity, dbCall,
    doAssign, doStraightToBilling, doUnassign,
    doRejectUnassignedWO, doDuplicateForReassignment, doReassign, doAdministrativeTransfer,
    doStartWork, doPauseWork, doCloseComplete,
    doMoveToInvoice, doFinishContractorInvoicing,
    doApproveInvoice, doMarkPaid, doCloseWithoutInvoice,
    doCloseReopenedFollowUp, doReopen, doReturnCompletedToField,
    doEditWorkOrder, doCapitalFlag, doCapitalDecline, doCapitalResume, doCapitalComplete, doAutoAssign,
    doSetEta, doSetTechnician, doAssignPortalTechnician, doPostNote, doDeleteActivity,
    doAddPhotos, doRemovePhoto, photoUploadItems, retryPhotoUploads, cancelPhotoUploads, photoDeleteErrors, retryPhotoDeletion,
    doAddPart, doUpdatePart, doDeletePart,
    doRequestP1PartOrder, doSetP1PartOrderStatus,
    doMarkSevenElevenSynced,
    doMarkContractorAttention, doAcknowledgeContractorAttention } = useWorkOrders({
      currentUser, workOrdersData: shellWorkOrdersData, invoices, setInvoices, fire,
      selectedWorkOrderId: selectedWO,
      selectedWorkOrderDetails,
      startDateInput, startTimeInput, pauseDateInput, pauseTimeInput,
      setSelectedWO, setAiNote, setPage,
      isManager,
      noteText, setNoteText, SERVICE_TO_TRADES, contractorFor,
      dateNow, timeNow, fmt,
    });
  const logout = async () => { await authLogout(); setWorkOrders([]); };
  const performLogout = async () => {
    setLogoutLoading(true);
    try {
      await logout();
    } finally {
      setLogoutLoading(false);
      setLogoutConfirmation(false);
    }
  };
  const handleLogout = async () => {
    if (hasDirtySensitiveForms() || hasCurrentSensitiveDrafts()) { setLogoutConfirmation(true); return; }
    await performLogout();
  };
  const modalActionStyle = {
    opacity: modalLoading ? 0.7 : 1,
    cursor: modalLoading ? "default" : "pointer",
    display: "flex",
    alignItems: "center",
    gap: 6,
  };
  const invoiceUiSession = useRef({ key: "", generation: 0 });
  const invoiceUiKey = JSON.stringify([directoryScopeKey(currentUser), modal, selectedWO]);
  if (invoiceUiSession.current.key !== invoiceUiKey) {
    invoiceUiSession.current = { key: invoiceUiKey, generation: invoiceUiSession.current.generation + 1 };
  }
  const captureInvoiceUiSession = () => {
    const generation = invoiceUiSession.current.generation;
    return () => invoiceUiSession.current.generation === generation;
  };
  const {
    newInv, setNewInv,
    selectedInvoice, setSelectedInvoice,
    submittedInvoiceNum, setSubmittedInvoiceNum, submittedInvoiceTarget,
    pdfBusy,
    nextInvNum, nextInvNumFromDb, resetNewInv,
    doSubmitInvoice: submitInvoice,
    doSaveDraftInvoice,
    doDownloadInvoice, doDeleteInvoice, doRejectInvoice, doBatchReviewInvoices, doRetractInvoiceRejection, doCorrectInvoiceTotal, doPlaceInvoicePaymentHold, doReleaseInvoicePaymentHold,
    lineAmount, invSubtotal,
  } = useInvoices({ currentUser, fire, initialInvoiceId: initialInvoiceRoute?.invoiceId ?? null });
  const selectedInvoiceInBootstrap = selectedInvoice
    ? invoices.find((invoice: any) => invoice.id === selectedInvoice) || null
    : null;
  const { data: selectedInvoiceLookup } = useInvoiceByIdQuery(
    selectedInvoice,
    isAuthenticated && page === "invoices" && Boolean(selectedInvoice),
    currentUser,
  );
  // Review can optimistically add a summary to the legacy array. That array
  // must not disable or outrank the versioned header query: the approval
  // transaction advances invoice_version, including for unchanged line items.
  const invoiceDetailRows = selectedInvoiceLookup
    ? [...invoices.filter(invoice => invoice.id !== selectedInvoice), selectedInvoiceLookup]
    : invoices;
  const selectedInvoiceData = selectedInvoiceLookup || selectedInvoiceInBootstrap || null;
  const { data: selectedInvoiceWorkOrder } = useWorkOrderByIdQuery(
    selectedInvoiceData?.wot,
    isAuthenticated && page === "invoices" && Boolean(selectedInvoice) && Boolean(selectedInvoiceData?.wot),
    currentUser,
  );
  const portalView = useMemo<PortalViewState>(() => ({
    page,
    selectedWorkOrderId: selectedWO || null,
    selectedInvoiceId: selectedInvoice || null,
    selectedBillingInvoiceId: selectedBillingInvoice || null,
    returnWorkOrderId: workflowReturn?.workOrderId || null,
    returnWorkOrderPage: workflowReturn?.page || null,
  }), [
    page,
    selectedBillingInvoice,
    selectedInvoice,
    selectedWO,
    workflowReturn?.page,
    workflowReturn?.workOrderId,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!currentUser?.id) {
      portalHistoryInitializedRef.current = false;
      applyingPortalHistoryRef.current = false;
      portalHistoryDepthRef.current = 0;
      lastPortalViewKeyRef.current = null;
      return;
    }

    const key = portalViewKey(portalView);
    const baseState = window.history.state && typeof window.history.state === "object"
      ? window.history.state
      : {};

    if (!portalHistoryInitializedRef.current) {
      const existingDepth = Number(baseState?.p1PortalDepth);
      portalHistoryDepthRef.current = Number.isFinite(existingDepth)
        ? existingDepth
        : 0;
      writePortalHistoryStateSafely(
        window.history,
        "replaceState",
        {
          ...baseState,
          [PORTAL_HISTORY_KEY]: portalView,
          p1PortalDepth: portalHistoryDepthRef.current,
          p1PortalScrollTop: window.scrollY || contentScrollRef.current?.scrollTop || 0,
        },
        portalUrlForView(window.location.href, portalView),
      );
      portalHistoryInitializedRef.current = true;
      lastPortalViewKeyRef.current = key;
      return;
    }

    if (applyingPortalHistoryRef.current) {
      applyingPortalHistoryRef.current = false;
      lastPortalViewKeyRef.current = key;
      return;
    }

    if (lastPortalViewKeyRef.current === key) return;

    flushPortalScrollPersistence();
    portalHistoryDepthRef.current += 1;
    writePortalHistoryStateSafely(
      window.history,
      "pushState",
      {
        ...window.history.state,
        [PORTAL_HISTORY_KEY]: portalView,
        p1PortalDepth: portalHistoryDepthRef.current,
        p1PortalScrollTop: 0,
      },
      portalUrlForView(window.location.href, portalView),
    );
    lastPortalViewKeyRef.current = key;
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      if (contentScrollRef.current) contentScrollRef.current.scrollTop = 0;
    });
  }, [currentUser?.id, flushPortalScrollPersistence, portalView]);

  useEffect(() => {
    if (typeof window === "undefined" || !currentUser?.id) return;
    const previousScrollRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";

    const persistWindowScroll = () => schedulePortalScrollPersistence(window.scrollY);

    window.addEventListener("scroll", persistWindowScroll, { passive: true });
    window.addEventListener("pagehide", flushPortalScrollPersistence);
    return () => {
      window.removeEventListener("scroll", persistWindowScroll);
      window.removeEventListener("pagehide", flushPortalScrollPersistence);
      flushPortalScrollPersistence();
      window.history.scrollRestoration = previousScrollRestoration;
    };
  }, [currentUser?.id, flushPortalScrollPersistence, schedulePortalScrollPersistence]);

  useEffect(() => {
    if (typeof window === "undefined" || !currentUser?.id) return;
    const onPopState = (event: PopStateEvent) => {
      // A browser Back request dismisses the top overlay first. Retain the
      // current view while its dirty guard asks; no form is unmounted here.
      if (requestTopModalClose("navigation")) {
        const currentView = portalView;
        writePortalHistoryStateSafely(window.history, "pushState", {
          ...window.history.state, [PORTAL_HISTORY_KEY]: currentView,
          p1PortalDepth: portalHistoryDepthRef.current,
          p1PortalScrollTop: latestScrollTopRef.current,
        }, portalUrlForView(window.location.href, currentView));
        return;
      }
      const restored = portalViewFromHistoryState(event.state);
      if (!restored) return;

      applyingPortalHistoryRef.current = true;
      portalHistoryDepthRef.current = Number(event.state?.p1PortalDepth) || 0;
      setPage(restored.page);
      setSelectedWO(restored.selectedWorkOrderId);
      setSelectedInvoice(restored.selectedInvoiceId);
      setSelectedBillingInvoice(restored.selectedBillingInvoiceId);
      setWorkflowReturn(restored.returnWorkOrderId ? {
        workOrderId: restored.returnWorkOrderId,
        page: restored.returnWorkOrderPage || "work_orders",
      } : null);
      setBillingDraftToEdit(null);
      setBillingSourceToStart(null);
      setBillingWorkOrderToStart(null);
      setModal(null);
      setAiNote(null);

      const scrollTop = Number(event.state?.p1PortalScrollTop) || 0;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          if (contentScrollRef.current) {
            contentScrollRef.current.scrollTop = scrollTop;
          }
          window.scrollTo({ top: scrollTop, left: 0, behavior: "auto" });
        });
      });
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [currentUser?.id, setSelectedInvoice, setSelectedWO, portalView]);

  const backFromWorkOrder = useCallback(() => {
    setAiNote(null);

    if (
      typeof window !== "undefined"
      && portalHistoryDepthRef.current > 0
      && portalViewFromHistoryState(window.history.state)?.selectedWorkOrderId
    ) {
      setWorkOrderReturnPage(null);
      window.history.back();
      return;
    }

    // Direct links do not have a portal list entry to restore, so retain the
    // existing deterministic fallback for those sessions.
    setSelectedWO(null);
    if (workOrderReturnPage) {
      setPage(workOrderReturnPage);
      setWorkOrderReturnPage(null);
    } else if (page !== "history") {
      setPage(isManager ? "work_orders" : "my_jobs");
    }
  }, [isManager, page, setSelectedWO, workOrderReturnPage]);

  const rememberWorkOrderReturn = useCallback((workOrderId: string) => {
    if (!workOrderId) return;
    setWorkflowReturn({
      workOrderId,
      page: page === "history"
        ? "history"
        : page === "wo_detail"
          ? "wo_detail"
          : page === "my_jobs"
            ? "my_jobs"
            : "work_orders",
    });
  }, [page]);

  const returnToWorkflowWorkOrder = useCallback(() => {
    if (!workflowReturn?.workOrderId) return false;
    setSelectedInvoice(null);
    setSelectedBillingInvoice(null);
    setBillingDraftToEdit(null);
    setBillingSourceToStart(null);
    setBillingWorkOrderToStart(null);
    setModal(null);
    setAiNote(null);
    setPage(workflowReturn.page || "work_orders");
    setSelectedWO(workflowReturn.workOrderId);
    setWorkflowReturn(null);
    return true;
  }, [setSelectedInvoice, setSelectedWO, workflowReturn]);

  const closeBillingInvoiceEditor = useCallback(() => {
    if (returnToWorkflowWorkOrder()) return;
    setModal(null);
    setBillingDraftToEdit(null);
    setBillingSourceToStart(null);
    setBillingWorkOrderToStart(null);
  }, [returnToWorkflowWorkOrder]);

  const openContractorInvoiceFromWorkOrder = useCallback((invoice: any, workOrderId: string) => {
    if (!invoice?.id || !workOrderId) return;
    rememberWorkOrderReturn(workOrderId);
    setSelectedInvoice(invoice.id);
    setSelectedWO(null);
    setAiNote(null);
    setPage("invoices");
  }, [rememberWorkOrderReturn, setSelectedInvoice, setSelectedWO]);
  // Holds the draft invoice (if any) the user clicked "Resume" on. Cleared
  // on modal close. Passed to InvoiceCreateModal to hydrate the form.
  const [resumeDraft, setResumeDraft] = useState<any>(null);
  const [invoiceSubmissionWarning, setInvoiceSubmissionWarning] = useState<{ scope: string; message: string } | null>(null);
  const loadCompleteInvoice = useInvoiceDocumentAction(currentUser, `${page}:${selectedInvoice || ""}:${selectedBillingInvoice || ""}`);
  const invoiceOpenSequence = useRef(0);
  const { data: resumeDraftWorkOrder } = useWorkOrderByIdQuery(
    resumeDraft?.wot,
    isAuthenticated && modal === "createInvoice" && Boolean(resumeDraft?.wot),
    currentUser,
  );
  const doSubmitInvoice = async (wo: any, data?: any, existingInvoiceId?: string | null, onFeedback?: InvoiceFeedbackReporter) => {
    const isCurrent = captureInvoiceUiSession();
    const scope = JSON.stringify(directoryScopeKey(currentUser));
    setInvoiceSubmissionWarning(null);
    const report: InvoiceFeedbackReporter = feedback => {
      if (!isCurrent()) return;
      if (feedback.kind === "warning") setInvoiceSubmissionWarning({ scope, message: feedback.message });
      onFeedback?.(feedback);
    };
    const ok = await submitInvoice(wo, data, existingInvoiceId ?? resumeDraft?.id ?? null, isCurrent, report);
    if (ok && isCurrent()) { setResumeDraft(null); setModal("invoiceSubmitted"); }
    return ok;
  };
  const doSaveDraft = async (wo: any, data?: any, existingInvoiceId?: string | null, onFeedback?: InvoiceFeedbackReporter) => {
    const isCurrent = captureInvoiceUiSession();
    const ok = await doSaveDraftInvoice(wo, data, existingInvoiceId ?? resumeDraft?.id ?? null, isCurrent, onFeedback);
    if (ok && isCurrent()) setResumeDraft(null);
    return ok;
  };
  const openCreateInvoice = async (draft?: { id?: string }) => {
    const sequence = ++invoiceOpenSequence.current;
    try {
      const complete = draft?.id ? await loadCompleteInvoice(draft.id, "edit") : null;
      if (sequence !== invoiceOpenSequence.current) return;
      setResumeDraft(complete); setModal("createInvoice");
    } catch (error) { fire(`Invoice could not be opened: ${safeErrorMessage(error)}`); }
  };  // Tick every 60s so SLA countdowns update live
  const [slaTick, forceTick] = useState(() => new Date());
  useEffect(() => { const i = setInterval(() => forceTick(new Date()), 60000); return () => clearInterval(i); }, []);

  const isDemoManager = currentUser?.role === "manager" && currentUser?.isDemo === true;
  useEffect(() => {
    if (!isDemoManager) return;
    // Demo-only simulated notifications. Off by default. Append ?demo=true to URL to enable
    // for a dramatic moment in a presentation (then real notifications come in v9 via Resend).
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("demo") !== "true") return;
    const t1 = setTimeout(() => setToast("New call from FSM - Store #33089, Dallas. Roller grill down."), 6000);
    const t2 = setTimeout(() => setToast(null), 9000);
    const t3 = setTimeout(() => setToast("Chris checked in at Store #35551"), 48000);
    const t4 = setTimeout(() => setToast(null), 51000);
    return () => { [t1, t2, t3, t4].forEach(clearTimeout); };
  }, [isDemoManager]);

  // Pre-fill the legacy `newInv` mirror used by the modal's other consumers.
  // The actual editable Invoice # field in InvoiceCreateModal hydrates itself
  // against nextInvNumFromDb (authoritative); this line just keeps any
  // downstream readers in sync with our best cache-derived guess.
  useEffect(() => {
    if (modal !== "createInvoice") return;
    setNewInv((n: any) => n.num ? n : { ...n, num: nextInvNum() });
  }, [modal, nextInvNum, setNewInv]);

  // Contractors must never see the real 7-Eleven NTE. Keep the source array
  // intact for staff calculations and replace the display value at the role
  // boundary for every contractor account, including company admins.
  const isContractorRole = currentUser?.role === "contractor";
  const contractorNteCap = currentUser?.contractorNteDisplay != null
    ? Number(currentUser.contractorNteDisplay)
    : 1000;
  const maskedWorkOrders = useMemo(
    () => isContractorRole
      ? workOrders.map((workOrder: any) => ({
          ...workOrder,
          nte: contractorNteCap,
          nteFlagThreshold: null,
          nteFlagged: false,
          nteFlagAmount: null,
        }))
      : workOrders,
    [contractorNteCap, isContractorRole, workOrders],
  );
  const selectedWorkOrderForView = useMemo(() => {
    if (!selectedWorkOrderLookup) return null;
    if (!isContractorRole) return selectedWorkOrderLookup;
    return {
      ...selectedWorkOrderLookup,
      nte: contractorNteCap,
      nteFlagThreshold: null,
      nteFlagged: false,
      nteFlagAmount: null,
    };
  }, [contractorNteCap, isContractorRole, selectedWorkOrderLookup]);
  const invoiceDetailWorkOrders = useMemo(() => {
    if (!selectedInvoiceWorkOrder) return [];
    return [isContractorRole
      ? {
          ...selectedInvoiceWorkOrder,
          nte: contractorNteCap,
          nteFlagThreshold: null,
          nteFlagged: false,
          nteFlagAmount: null,
        }
      : selectedInvoiceWorkOrder];
  }, [contractorNteCap, isContractorRole, selectedInvoiceWorkOrder]);

  const woData = useMemo(
    () => selectedWO
      ? maskedWorkOrders.find((w: any) => w.id === selectedWO)
        || selectedWorkOrderForView
      : null,
    [maskedWorkOrders, selectedWO, selectedWorkOrderForView]
  );
  const capitalReviewCheckout = Boolean(
    woData
    && ["capital", "pending_capital_completion"].includes(woData.status)
    && (woData.visits || []).some((visit: { checkOutAt?: string | null }) => !visit.checkOutAt),
  );
  const resetReopenForm = useCallback(() => {
    setReopenTarget(null);
    setReopenMode("");
    setReopenReason("");
    setReopenError("");
  }, []);
  const closeReopenModal = useCallback(() => {
    setModal(null);
    resetReopenForm();
  }, [resetReopenForm]);
  const requestReopen = useCallback((workOrder: ReopenTarget) => {
    if (!isManager || invoiceController) {
      fire("Operational staff access is required to reopen work orders");
      return;
    }
    if (!workOrder?.id || workOrder.status !== "closed") {
      fire("Only a closed work order can be reopened");
      return;
    }
    setReopenTarget(workOrder);
    setReopenMode("");
    setReopenReason("");
    setReopenError("");
    setModal("reopen");
  }, [fire, invoiceController, isManager]);
  const invoiceFormWorkOrder = useMemo(
    () => resumeDraft?.wot
      ? maskedWorkOrders.find((workOrder: any) => workOrder.id === resumeDraft.wot)
        || resumeDraftWorkOrder
        || null
      : woData,
    [maskedWorkOrders, resumeDraft?.wot, resumeDraftWorkOrder, woData],
  );

  useEffect(() => {
    if (isManager || !selectedWO) return;
    const lookupSucceeded = isVaCoordinator ? vaWorkOrderQuery.isSuccess : selectedWorkOrderQuery.isSuccess;
    const lookupFound = isVaCoordinator ? vaWorkOrderQuery.data !== null : selectedWorkOrderQuery.data !== null;
    if (!lookupSucceeded || lookupFound) return;
    setSelectedWO(null);
    setAiNote(null);
    setPage(isVaCoordinator ? "work_orders" : "my_jobs");
  }, [
    isManager,
    isVaCoordinator,
    selectedWO,
    selectedWorkOrderQuery.data,
    selectedWorkOrderQuery.isSuccess,
    vaWorkOrderQuery.data,
    vaWorkOrderQuery.isSuccess,
    setAiNote,
    setPage,
    setSelectedWO,
  ]);

  useEffect(() => {
    if (!selectedWorkOrderBeingRead || !isManager || !selectedWO || !woData?.hasUnreadNotes || !woData?.latestNoteAt) return;
    if (notesSeenInFlight.current.has(selectedWO)) return;

    const workOrderId = selectedWO;
    const latestNoteAt = woData.latestNoteAt;
    const request = markWorkOrderNotesSeen(workOrderId, latestNoteAt)
      .then(updatedAt => {
        notesSeenVersions.current.set(workOrderId, updatedAt);
        const markSeen = (items: any[] | undefined) => items?.map((wo: any) =>
          wo.id === workOrderId
            ? { ...wo, staffNotesSeenAt: latestNoteAt, hasUnreadNotes: false, updatedAt }
            : wo
        );
        setWorkOrders((items: any[]) => markSeen(items) || []);
        qc.setQueryData(WORK_ORDERS_KEY, markSeen);
        qc.setQueriesData({ queryKey: WORK_ORDER_BY_ID_KEY }, (workOrder: any) =>
          workOrder?.id === workOrderId
            ? { ...workOrder, staffNotesSeenAt: latestNoteAt, hasUnreadNotes: false, updatedAt }
            : workOrder
        );
        if (currentUser) void invalidatePortalPlan(qc, currentUser, { refreshIdentity: false, targets: [
          { family: "work_detail", id: workOrderId }, { family: "work_pages", subset: "staff" }, { family: "work_pages", subset: "notes" },
          { family: "work_counts", subset: "staff" }, { family: "navigation" },
        ] }, isPortalVisible());
        return updatedAt;
      })
      .catch((error: any) => {
        fire(`Could not clear new-note indicator: ${safeErrorMessage(error)}`);
        return null;
      })
      .finally(() => {
        if (notesSeenInFlight.current.get(workOrderId) === request) {
          notesSeenInFlight.current.delete(workOrderId);
        }
      });
    notesSeenInFlight.current.set(workOrderId, request);
  }, [fire, isManager, qc, currentUser, selectedWorkOrderBeingRead, selectedWO, setWorkOrders, woData?.hasUnreadNotes, woData?.latestNoteAt]);

  const shellFormState = useMemo(() => ({ etaDateInput, etaTimeInput, editWoForm, reassignTarget,
    rejectWorkOrderReason, reopenMode, reopenReason, startDateInput, startTimeInput,
    startNotesInput, pauseDateInput, pauseTimeInput, pauseReasonInput, partDescInput, partNumInput, partEtaInput, pausePartsList,
    pauseNotesInput, closeDateInput, closeTimeInput, assetMakeInput, assetModelInput,
    assetSerialInput, assetYearInput, resolutionInput, resolutionNotesInput }),
  [etaDateInput, etaTimeInput, editWoForm, reassignTarget, rejectWorkOrderReason,
    reopenMode, reopenReason, startDateInput, startTimeInput, startNotesInput,
    pauseDateInput, pauseTimeInput, pauseReasonInput, partDescInput, partNumInput, partEtaInput, pausePartsList, pauseNotesInput,
    closeDateInput, closeTimeInput, assetMakeInput, assetModelInput, assetSerialInput,
    assetYearInput, resolutionInput, resolutionNotesInput]);
  const shellScope = `${currentUser?.id || ""}:${modal || ""}:${woData?.id || reopenTarget?.id || ""}`;
  const shellDismissal = useUnsavedChangesGuard({
    scopeKey: shellScope,
    enabled: isAuthenticated && isShellActionForm(modal),
    dirty: administrativeTransferDirty || (shellFormSession.current === shellScope
      && shellFormBaseline.current !== shellFormSnapshot(modal, shellFormState)),
    busy: modalLoading,
    onClose: () => {
      setModal(null); setPendingDelete(null); setRejectWorkOrderReason("");
      setAdministrativeTransferDirty(false); resetReopenForm();
    },
  });
  useEffect(() => {
    if (shellFormSession.current === shellScope) return;
    shellFormSession.current = shellScope;
    setAdministrativeTransferDirty(false);
    setFollowUpCloseSnapshot(modal === "closeReopenedFollowUp" && woData ? {
      id: woData.id, workflowCycle: Number(woData.workflowCycle || 0),
      contractorAssignmentVersion: Number(woData.contractorAssignmentVersion || 0), updatedAt: woData.updatedAt || null,
    } : null);
    const initial = { ...shellFormState };
    if (!woData) { shellFormBaseline.current = shellFormSnapshot(modal, initial); return; }
    const storeNow = dateTimeInputPartsInTimeZone(
      new Date(),
      timezoneForWorkOrder(woData),
    );
    if (modal === "setEta") {
      initial.etaDateInput = storeNow.date; initial.etaTimeInput = "14:00";
      setEtaDateInput(storeNow.date);
      setEtaTimeInput("14:00");
    }
    if (modal === "editWO") { initial.editWoForm = {
      priority: woData.priority || "",
      store: woData.store || "",
      city: woData.city || "",
      addr: woData.addr || "",
      lineOfService: woData.lineOfService || "",
      businessService: woData.businessService || "",
      category: woData.category || "",
      subCategory: woData.subCategory || "",
      afm: woData.afm || "",
      afmEmail: woData.afmEmail || "",
      summary: woData.summary || "",
      description: woData.description || "",
    }; setEditWoForm(initial.editWoForm); }
    if (modal === "reassign") {
      initial.reassignTarget = "";
      setReassignTarget("");
    }
    if (modal === "startWork") {
      initial.startDateInput = storeNow.date; initial.startTimeInput = storeNow.time; initial.startNotesInput = "";
      setStartDateInput(storeNow.date);
      setStartTimeInput(storeNow.time);
      setStartNotesInput("");
      setStartWorkError("");
    }
    if (modal === "pauseWork") {
      initial.pauseDateInput = storeNow.date; initial.pauseTimeInput = storeNow.time;
      initial.pauseReasonInput = ""; initial.pausePartsList = []; initial.pauseNotesInput = "";
      initial.partDescInput = ""; initial.partNumInput = ""; initial.partEtaInput = "";
      setPauseDateInput(storeNow.date);
      setPauseTimeInput(storeNow.time);
      setPauseReasonInput("");
      setPartDescInput("");
      setPartNumInput("");
      setPartEtaInput("");
      setPausePartsList([]);
      setPauseNotesInput("");
      setPauseWorkError("");
    }
    if (modal === "closeComplete") {
      Object.assign(initial, { closeDateInput: storeNow.date, closeTimeInput: storeNow.time,
        assetMakeInput: woData.assetMake || "", assetModelInput: woData.assetModel || "",
        assetSerialInput: woData.assetSerial || "", assetYearInput: woData.assetYear || "",
        resolutionInput: "", resolutionNotesInput: woData.resolutionNotes || "" });
      setCloseDateInput(storeNow.date);
      setCloseTimeInput(storeNow.time);
      setAssetMakeInput(woData.assetMake || "");
      setAssetModelInput(woData.assetModel || "");
      setAssetSerialInput(woData.assetSerial || "");
      setAssetYearInput(woData.assetYear || "");
      setResolutionInput("");
      setResolutionNotesInput(woData.resolutionNotes || "");
      setCloseCompleteError("");
    }
    shellFormBaseline.current = shellFormSnapshot(modal, initial);
  }, [modal, woData, shellScope, shellFormState]);

  const nav = useCallback((p: string) => {
    if (isVaCoordinator && p !== "work_orders" && p !== "wo_detail") {
      setPage("work_orders");
      setSelectedWO(null);
      return;
    }
    setFocusedBilling(false);
    setPage(p);
    setSelectedWO(null);
    setSelectedBillingInvoice(null);
    setWorkflowReturn(null);
    setBillingDraftToEdit(null);
    setBillingSourceToStart(null);
    setBillingWorkOrderToStart(null);
    setAiNote(null);
    setWorkOrderReturnPage(null);
    setWorkOrderStoreView(null);
  }, [isVaCoordinator]);
  const openUnassignedWorkOrders = useCallback(() => {
    setSearch("");
    setFilterC("all");
    setFilterP("all");
    setFilterStatus("unassigned");
    nav("work_orders");
  }, [nav]);
  const openStoreWorkOrders = useCallback((storeNumber: string) => {
    const exactStoreNumber = String(storeNumber || "").trim();
    if (!exactStoreNumber) return;

    setSearch(exactStoreNumber);
    setFilterC("all");
    setFilterP("all");
    setFilterStatus("all");
    nav("work_orders");
    workOrderStoreViewSequenceRef.current += 1;
    setWorkOrderStoreView({
      requestId: workOrderStoreViewSequenceRef.current,
      storeNumber: exactStoreNumber,
    });
  }, [nav]);

  // Lists own their cursor pages; the shell retains only exact records needed
  // by the active detail or editor flow.
  const billingInvoices: any[] = [];
  const { data: selectedBillingInvoiceLookup } = useBillingInvoiceByIdQuery(
    selectedBillingInvoice,
    isAuthenticated && page === "billing" && isManager && Boolean(selectedBillingInvoice),
    currentUser,
  );
  const selectedBillingInvoiceData = selectedBillingInvoiceLookup || null;
  const { data: selectedBillingWorkOrder } = useWorkOrderByIdQuery(
    selectedBillingInvoiceData?.wot,
    isAuthenticated
      && page === "billing"
      && isManager
      && Boolean(selectedBillingInvoice)
      && Boolean(selectedBillingInvoiceData?.wot),
    currentUser,
  );
  const billingReadyWorkOrders = useMemo(() => {
    return maskedWorkOrders
      .filter((workOrder: any) =>
        ["pending_invoice", "pending_payment"].includes(workOrder.status),
      )
      .map((workOrder: any) => ({
        ...workOrder,
        billingInvoice: workOrder.billingInvoiceId
          ? { id: workOrder.billingInvoiceId }
          : null,
      }))
      .sort((a: any, b: any) =>
        new Date(b.billingReadyAt || b.updatedAt || 0).getTime()
        - new Date(a.billingReadyAt || a.updatedAt || 0).getTime(),
      );
  }, [maskedWorkOrders]);
  const staffWorkRows = useMemo(
    () => {
      const embeddedTodos = maskedWorkOrders
        .map((workOrder: any) => workOrder.staffTodo)
        .filter(Boolean);
      const embeddedReads = maskedWorkOrders
        .filter((workOrder: any) => workOrder.staffReadThroughAt)
        .map((workOrder: any) => ({
          userId: currentUser?.id || "",
          workOrderId: workOrder.id,
          readThroughAt: workOrder.staffReadThroughAt,
        }));

      return buildStaffWorkRows({
        workOrders: maskedWorkOrders,
        todos: embeddedTodos,
        reads: embeddedReads,
        profiles: shellLabels.items,
        readyWorkOrderIds: new Set(billingReadyWorkOrders.map((workOrder: any) => workOrder.id)),
        currentUserId: currentUser?.id || "",
      });
    },
    [
      billingReadyWorkOrders,
      currentUser?.id,
      maskedWorkOrders,
      shellLabels.items,
    ],
  );
  const dashboardWorkOrders = useMemo(() => {
    const unreadIds = new Set(
      staffWorkRows
        .filter(row => row.isUnread)
        .map(row => row.workOrder.id),
    );
    return maskedWorkOrders.map((workOrder: any) => ({
      ...workOrder,
      // Dashboard unread is intentionally per login; the 7-Eleven-sync flag
      // remains a separate, shared workflow state.
      hasUnreadNotes: unreadIds.has(workOrder.id),
    }));
  }, [maskedWorkOrders, staffWorkRows]);
  const staffUnreadCount = navigationSummary?.staffUnreadCount ?? null;
  const staffMyTodoCount = navigationSummary?.myTodoCount ?? null;
  const selectedStaffTodo = useMemo(
    () => woData?.staffTodo || null,
    [woData?.staffTodo],
  );
  const selectedStaffTodoOwner = useMemo(
    () => selectedStaffTodo
      ? shellLabels.items.find(profile => profile.id === selectedStaffTodo.ownerId) || null
      : null,
    [selectedStaffTodo, shellLabels.items],
  );
  const loadBillingInvoiceForExport = async (invoice: { id: string }, purpose: "pdf" | "csv" = "pdf") => {
    const exportInvoice = await loadCompleteInvoice(invoice.id, purpose, true);
    assertStaffInvoiceIntegrity(exportInvoice);
    return exportInvoice;
  };
  const doDownloadBillingInvoice = async (invoice: any) => {
    try {
      // Always reload the exact invoice before creating an external document.
      // A stale or historically truncated line array must never be rendered
      // beside a header total that was calculated from more lines.
      const exportInvoice = await loadBillingInvoiceForExport(invoice);
      const externalWorkOrderId = canonicalSevenElevenWorkOrderId(
        exportInvoice.externalWorkOrderId
          || exportInvoice.wot
          || exportInvoice.workOrderId,
      );
      const { triggerBlobDownload, generateStaffInvoicePDFBlob, loadLogoDataUrl } = await import("../lib/invoicePdf");
      const logoDataUrl = await loadLogoDataUrl();
      loadCompleteInvoice.assertCurrent();
      const blob = generateStaffInvoicePDFBlob({
        num: exportInvoice.num,
        documentKind: exportInvoice.documentKind || "invoice",
        wot: externalWorkOrderId || "Standalone",
        store: exportInvoice.store || "",
        storeAddr: exportInvoice.storeAddr || "",
        invoiceDate: exportInvoice.invoiceDate || exportInvoice.invoiceDateRaw || "",
        serviceDate: exportInvoice.serviceDate || exportInvoice.serviceDateRaw || "",
        terms: exportInvoice.terms || "Net 30",
        cme: exportInvoice.cme || "",
        lines: exportInvoice.lines || [],
        subtotal: exportInvoice.subtotal || 0,
        salesTax: exportInvoice.salesTax || 0,
        total: exportInvoice.total || 0,
      }, logoDataUrl);
      const documentLabel = exportInvoice.documentKind === "capital_quote" ? "Capital-Quote" : "Invoice";
      triggerBlobDownload(blob, `${documentLabel}-${exportInvoice.num}-${externalWorkOrderId || "Standalone"}.pdf`);
      fire(`${documentLabel === "Capital-Quote" ? "Capital quote" : "Invoice"} ${exportInvoice.num} downloaded`);
    } catch (e: any) {
      fire(`Download failed: ${safeErrorMessage(e)}`);
    }
  };
  const doDownloadBillingInvoiceCsv = async (invoice: any) => {
    try {
      const exportInvoice = await loadBillingInvoiceForExport(invoice, "csv");
      if (exportInvoice.documentKind === "capital_quote" && (!isManager || invoiceController || currentUser?.active !== true)) {
        throw new Error("Only operational billing staff can download a capital quote CSV");
      }
      const { downloadStaffInvoiceCsv } = await import("../lib/invoiceCsv");
      loadCompleteInvoice.assertCurrent();
      downloadStaffInvoiceCsv({
        ...exportInvoice,
        externalWorkOrderId: canonicalSevenElevenWorkOrderId(
          exportInvoice.externalWorkOrderId
            || exportInvoice.wot
            || exportInvoice.workOrderId,
        ),
      });
      fire(`${exportInvoice.documentKind === "capital_quote" ? "Capital quote" : "Invoice"} ${exportInvoice.num} SaasAnt CSV downloaded`);
    } catch (e: any) {
      fire(`CSV download failed: ${safeErrorMessage(e)}`);
    }
  };
  const doDeleteBillingInvoice = async (invoice: any) => {
    try {
      const key = `${currentUser?.id}:${invoice.id}`;
      const attempt = billingDeleteAttempts.current.get(key) || createStaffFinancialAttempt();
      billingDeleteAttempts.current.set(key, attempt);
      const snapshot = captureStaffInvoiceSnapshot(invoice);
      const command = attempt.delete({ expectedInvoiceVersion: snapshot.expectedInvoiceVersion,
        expectedAssignmentVersion: snapshot.expectedAssignmentVersion, expectedWorkflowCycle: snapshot.expectedWorkflowCycle });
      await billingFetch(`/api/billing-invoices?id=${encodeURIComponent(invoice.id)}`, {
        method: "DELETE", body: JSON.stringify(command),
      });
      attempt.confirmed();
      billingDeleteAttempts.current.delete(key);
      setSelectedBillingInvoice(null);
      await refreshBillingMutation(invoice.id, invoice.wot);
      fire(`Invoice #${invoice.num} deleted`);
    } catch (e: any) {
      fire(`Delete failed: ${safeErrorMessage(e)}`);
    }
  };
  const doMarkBillingInvoiceBilled = async (invoice: any) => {
    try {
      const payload = await billingFetch(
        `/api/billing-invoices?id=${encodeURIComponent(invoice.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ action: "mark_billed" }),
        },
      );
      qc.setQueryData(BILLING_INVOICES_KEY, (items: any[] | undefined) =>
        (items || []).map(item => item.id === invoice.id ? payload.invoice : item),
      );
      await refreshBillingMutation(invoice.id, invoice.wot, true);
      fire(payload.finalization?.pendingCapitalCompletion
        ? `Capital quote #${invoice.num} submitted to 7-Eleven; work remains open pending completion`
        : `Invoice #${invoice.num} sent to 7-Eleven; work order closed`);
    } catch (e: any) {
      fire(`Billing update failed: ${safeErrorMessage(e)}`);
      throw e;
    }
  };
  const doMarkBillingInvoiceReady = async (invoice: any) => {
    try {
      const payload = await billingFetch(
        `/api/billing-invoices?id=${encodeURIComponent(invoice.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ action: "mark_ready" }),
        },
      );
      await refreshBillingMutation(invoice.id, invoice.wot);
      fire(`${invoice.documentKind === "capital_quote" ? "Capital quote" : "Invoice"} #${invoice.num} is ready for 7-Eleven`);
      return payload.invoice;
    } catch (e: any) {
      fire(`Ready-for-7-Eleven update failed: ${safeErrorMessage(e)}`);
      throw e;
    }
  };
  const doSetBillingInvoiceNteWait = async (invoice: any, waitingOnNteApproval: boolean) => {
    try {
      const payload = await billingFetch(
        `/api/billing-invoices?id=${encodeURIComponent(invoice.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ action: "set_nte_waiting", waitingOnNteApproval }),
        },
      );
      await refreshBillingMutation(invoice.id, invoice.wot);
      await Promise.all([
        qc.invalidateQueries({ queryKey: WORK_ORDER_NTE_WAIT_INDICATORS_KEY }),
        invalidatePortalPlan(qc, currentUser, { refreshIdentity: false, targets: [
          { family: "work_pages" }, { family: "work_counts" },
        ] }, isPortalVisible()),
      ]);
      fire(waitingOnNteApproval
        ? `Invoice #${invoice.num} marked waiting on NTE approval`
        : `NTE waiting tag cleared for invoice #${invoice.num}`);
      return payload.invoice;
    } catch (error: any) {
      fire(`NTE status update failed: ${safeErrorMessage(error)}`);
      throw error;
    }
  };
  const doConvertQuoteToBillingInvoice = async (payload: Record<string, unknown>, isFormCurrent: () => boolean = () => true, onAccepted?: () => void) => {
    const isSessionCurrent = captureInvoiceUiSession();
    const isCurrent = () => isSessionCurrent() && isFormCurrent();
    if (!isCurrent()) return;
    const result = await billingFetch("/api/billing-invoices", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const invoice = result.invoice;
    if (!isCurrent()) return invoice;
    onAccepted?.();
    qc.setQueryData(BILLING_INVOICES_KEY, (items: any[] | undefined) => {
      if (!invoice?.id) return items || [];
      return [invoice, ...(items || []).filter((item) => item.id !== invoice.id)];
    });
    await refreshBillingMutation(invoice?.id, invoice?.wot);
    if (!isCurrent()) return invoice;
    fire(`Invoice #${invoice?.num || ""} draft created`);
    if (invoice?.id) {
      setSelectedWO(null);
      setSelectedBillingInvoice(invoice.id);
      setPage("billing");
    }
    return invoice;
  };
  const openBillingForWorkOrder = (workOrderId: string, preserveWorkOrderReturn = false) => {
    if (preserveWorkOrderReturn) rememberWorkOrderReturn(workOrderId);
    setBillingDraftToEdit(null);
    setBillingSourceToStart(null);
    setBillingWorkOrderToStart(workOrderId);
    setSelectedBillingInvoice(null);
    setPage("billing");
    setModal("createBillingInvoice");
  };
  const openBillingFromWorkOrder = (workOrderId: string, billingInvoiceId?: string | null) => {
    rememberWorkOrderReturn(workOrderId);
    setSelectedWO(null);
    setAiNote(null);
    if (billingInvoiceId) {
      setBillingDraftToEdit(null);
      setBillingSourceToStart(null);
      setBillingWorkOrderToStart(null);
      setSelectedBillingInvoice(billingInvoiceId);
      setPage("billing");
      return;
    }
    openBillingForWorkOrder(workOrderId);
  };
  const approveInvoiceAndOpenBilling = async (invoice: any) => {
    if (!invoice?.id || !invoice?.wot) return false;
    const approved = await doApproveInvoice(invoice.id);
    if (!approved) return false;

    rememberWorkOrderReturn(invoice.wot);
    setBillingDraftToEdit(null);
    setBillingSourceToStart(invoice.id);
    setBillingWorkOrderToStart(invoice.wot);
    setSelectedBillingInvoice(null);
    setPage("billing");
    setModal("createBillingInvoice");
    return true;
  };
  const refreshStaffWork = useCallback(async (workOrderId?: string) => {
    if (!currentUser) return;
    await invalidatePortalPlan(qc, currentUser, { refreshIdentity: false, targets: [
      { family: "staff_todos" }, { family: "staff_reads" }, { family: "work_detail", id: workOrderId },
      { family: "work_pages", subset: "staff" }, { family: "work_counts", subset: "staff" }, { family: "navigation" },
    ] }, isPortalVisible());
  }, [currentUser, qc]);
  const runStaffWorkAction = async (
    workOrderId: string,
    action: () => Promise<unknown>,
    successMessage: string,
  ) => {
    setStaffWorkBusyId(workOrderId);
    try {
      await action();
      await refreshStaffWork(workOrderId);
      fire(successMessage);
    } catch (error: any) {
      fire(`My Work update failed: ${safeErrorMessage(error)}`);
    } finally {
      setStaffWorkBusyId(null);
    }
  };
  const openStaffWorkOrder = (row: StaffWorkRow) => {
    setWorkOrderReturnPage("staff_work");
    setSelectedWO(row.workOrder.id);
    setAiNote(null);
    setPage("wo_detail");
  };
  const openUnreadStaffWork = () => {
    setStaffWorkFilter("unread");
    nav("staff_work");
  };
  const handleStraightToBilling = async (workOrderId: string) => {
    const moved = await doStraightToBilling(workOrderId);
    if (!moved) return;
    rememberWorkOrderReturn(workOrderId);
    setSelectedWO(null);
    setAiNote(null);
    openBillingForWorkOrder(workOrderId);
  };
  const handleCapitalCompleted = async (workOrderId: string) => {
    const completed = await doCapitalComplete(workOrderId);
    if (!completed) return false;
    openBillingFromWorkOrder(workOrderId);
    return true;
  };

  useEffect(() => {
    if (!selectedWorkOrderBeingRead || !isManager || !selectedWO || !woData) return;
    const latestNotificationAt = latestContractorActivityAt(woData);
    if (!latestNotificationAt) return;

    const existingReadThroughAt = woData.staffReadThroughAt || null;
    if (
      existingReadThroughAt
      && new Date(existingReadThroughAt).getTime()
        >= new Date(latestNotificationAt).getTime()
    ) return;
    if (staffReadInFlight.current.has(selectedWO)) return;

    const workOrderId = selectedWO;
    staffReadInFlight.current.add(workOrderId);
    void markStaffWorkOrderRead(workOrderId, latestNotificationAt)
      .then(() => refreshStaffWork(workOrderId))
      .catch((error: any) => {
        fire(`Could not mark update read: ${safeErrorMessage(error)}`);
      })
      .finally(() => staffReadInFlight.current.delete(workOrderId));
  }, [
    fire,
    isManager,
    qc,
    selectedWO,
    woData,
    refreshStaffWork,
    selectedWorkOrderBeingRead,
  ]);
  const getUser = shellLabels.getUser;
  const myWOs = useMemo(
    () => currentUser?.role === "contractor"
      ? maskedWorkOrders.filter((w: any) =>
          w.contractor === (currentUser.contractorAccountId || currentUser.id),
        )
      : maskedWorkOrders,
    [maskedWorkOrders, currentUser]
  );
  const filteredWOs = useMemo(
    () => myWOs.filter(w => {
      // Archived closed jobs (>24h past close) leave the active board -> History only.
      if (isArchivedClosed(w)) return false;
      if (search) {
        const q = search.trim().toLowerCase();
        const haystack = [
          w.id,
          w.incidentId,
          w.store,
          w.city,
          w.addr,
          w.summary,
          w.description,
        ].filter(Boolean).join(" ").toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      if (filterC !== "all" && w.contractor !== filterC) return false;
      if (filterP !== "all" && w.priority !== filterP) return false;
      if (filterStatus !== "all" && w.status !== filterStatus) return false;
      return true;
    }),
    [myWOs, search, filterC, filterP, filterStatus]
  );
  const statusCounts = useMemo(() => {
    const localClosed = workOrders.filter(w => w.status === "closed");
    return {
      openCount: navigationSummary?.openCount ?? null,
      p1Unassigned: navigationSummary?.p1UnassignedCount ?? null,
      capitalCount: navigationSummary?.capitalCount ?? null,
      pendAppr: navigationSummary?.pendingApprovalCount ?? null,
      closedWOs: localClosed,
      historyCount: navigationSummary?.historyCount ?? null,
      slaBreached: navigationSummary?.slaBreachedCount ?? null,
    };
  }, [navigationSummary, workOrders]);
  const {
    openCount, p1Unassigned, capitalCount, pendAppr,
    closedWOs, historyCount, slaBreached,
  } = statusCounts;
  // Realtime subscription propagates the same change to other clients within ~200ms.

  const doCreateWO = async (newWO: any) => {
    if (!currentUser?.id || currentUser.active !== true) return { ok: false, error: { msg: "Sign in with an active account to create a work order." } };
    // WOT# is the ONLY required field. Everything else is optional with
    // sensible defaults - manual intake must never be blocked on data we
    // don't have yet.
    const wot = (newWO.wot || "").trim();
    if (!wot) { return { ok: false, error: { msg: "WOT number is required." } }; }
    // Dedup: case-insensitive, trimmed. Local cache catches most duplicates
    // (incl. ones I just created); DB lookup catches duplicates that
    // landed from another session since this page loaded. Same WOT/FWKD
    // means double-dispatch risk (Jeremy's Nuance B), so we surface the
    // existing WO by name with an "open it" affordance, not a generic error.
    const wotLc = wot.toLowerCase();
    const localDup = workOrders.find(w => w.id?.toLowerCase() === wotLc);
    if (localDup) {
      return { ok: false, error: { msg: `${localDup.id} already exists - open it instead?`, openWoId: localDup.id } };
    }
    try {
      const dbDup = await findExistingWoId(wot);
      if (dbDup) {
        if (dbDup.deleted) {
          return { ok: false, error: { msg: `${dbDup.id} was previously deleted — contact a manager to restore it` } };
        }
        return { ok: false, error: { msg: `${dbDup.id} already exists — open it instead?`, openWoId: dbDup.id } };
      }
    } catch (e: any) {
      return { ok: false, error: { msg: `Dedup check failed: ${safeErrorMessage(e)}` } };
    }
    // Assign-on-create: blank -> Unassigned; a contractor id -> Assigned.
    const contractor = newWO.assign || null;
    const status = contractor ? "assigned" : "unassigned";
    let contractorName: string | null = null;
    if (contractor) {
      try {
        const selected = await loadDirectorySelection("assignable_contractors", contractor);
        if (!selected) return { ok: false, error: { msg: "Choose an available contractor." } };
        contractorName = selected.name;
      } catch (error) { return { ok: false, error: { msg: safeErrorMessage(error) } }; }
    }
    const dispatchedAt = contractor ? new Date().toISOString() : null;
    // Priority defaults to P4 (standard) when left blank. Text fields default
    // to "" so the UI renders cleanly; a missing incident remains null.
    const priority = newWO.priority || "p4";
    const incidentId = (newWO.incidentId || "").trim() || null;
    const wo = {
      id: wot,
      incidentId,
      store: (newWO.store || "").trim(),
      city: (newWO.city || "").trim(),
      addr: (newWO.addr || "").trim(),
      lineOfService: (newWO.lineOfService || "").trim(),
      businessService: (newWO.businessService || "").trim(),
      category: (newWO.category || "").trim(),
      subCategory: (newWO.subCategory || "").trim(),
      summary: (newWO.summary || "").trim(),
      description: (newWO.description || "").trim(),
      priority,
      status,
      contractor,
      afm: (newWO.afm || "").trim(),
      afmEmail: (newWO.afmEmail || "").trim(),
      functionalStatus: contractor ? "Dispatched" : "New",
      dispatchedAt,
      source: "manual",
    };
    const createdText = `Work order created manually by ${currentUser.name}.`;
    const assignedText = contractor ? `Assigned to ${contractorName} by ${currentUser.name}.` : null;
    // Optimistic local insert (with both activity entries).
    const optimisticActivities = [localActivity(createdText, "system")];
    if (assignedText) {
      optimisticActivities.unshift(
        localActivity(assignedText, "system", false, "work_order_assignment", false, true),
      );
    }
    setWorkOrders(prev => [{ ...wo, age: "now", activities: optimisticActivities, photos: [] }, ...prev]);
    try {
      let attempt = workOrderCreationAttempts.current.get(wot);
      if (attempt && !attempt.matches(wo)) throw new AssignmentCommandError("PT409",
        "An earlier creation is unconfirmed. Reopen the work order or retry the unchanged form before editing it.");
      if (!attempt) {
        attempt = createWorkOrderCreationAttempt(wo);
        workOrderCreationAttempts.current.set(wot, attempt);
      }
      await attempt.run((captured, operationId, startedAt) => insertWorkOrder(captured, createdText, "System", operationId, startedAt));
      workOrderCreationAttempts.current.delete(wot);
      // Assignment evidence is created inside the atomic create command.
      if (contractor) {
        await notificationFetch("/api/notifications/dispatch", {
          workOrderId: wot,
          contractorId: contractor,
        });
      }
      fire(contractor
        ? `Work order ${wot} created. Assigned to ${contractorName}.`
        : `Work order ${wot} created. Added to Unassigned.`);
      if (currentUser) await invalidatePortalPlan(qc, currentUser, { refreshIdentity: false, targets: [
        { family: "work_pages" }, { family: "work_counts" }, { family: "work_detail", id: wot },
        { family: "navigation" }, { family: "directory_workload", id: contractor || undefined },
      ] }, isPortalVisible());
      return true;
    } catch (e: any) {
      // Roll back the optimistic card so no phantom WO lingers, and surface
      // the failure inline in the modal - never a silent failure.
      setWorkOrders(prev => prev.filter(w => w.id !== wo.id));
      if (e instanceof AssignmentCommandError && ["22023", "42501", "23505", "ASSIGNMENT_UNAVAILABLE"].includes(e.code)) {
        workOrderCreationAttempts.current.delete(wot);
      }
      const msg = String(safeErrorMessage(e));
      // The async DB dedup above usually catches this, but a race between
      // the pre-check and the insert can still trip the unique constraint.
      // When that happens we don't know the existing id from the error
      // alone, so look it up before showing the open affordance.
      if (/duplicate|unique/i.test(msg)) {
        try {
          const existing = await findExistingWoId(wot);
          return { ok: false, error: existing
            ? existing.deleted
              ? { msg: `${existing.id} was previously deleted — contact a manager to restore it` }
              : { msg: `${existing.id} already exists — open it instead?`, openWoId: existing.id }
            : { msg: "That WOT number already exists — try a different one." } };
        } catch {
          return { ok: false, error: { msg: "That WOT number already exists - try a different one." } };
        }
      } else {
        return { ok: false, error: { msg: `Save failed: ${msg}` } };
      }
      return false;
    }
  };

  const doAiEnhance = () => {
    setAiEnhancing(true);
    setTimeout(() => {
      // Placeholder. Wired to Claude API in v9 (right before handover).
      // The generic message lets us show the feature exists without faking output that could be challenged in a demo.
      setAiNote("__PREVIEW__");
      setAiEnhancing(false);
    }, 800);
  };

  const contractorActiveBadge = navigationSummary?.contractorActiveCount ?? null;
  const contractorInvoiceBadge = navigationSummary?.contractorInvoiceCount || null;
  const contractorAttentionBadge = navigationSummary?.contractorAttentionCount || null;
  const navigationRole = portalNavigationRole({ invoiceController, isManager, isVaCoordinator });
  // Focused pages simplify their content/actions, not the role-based navigation.
  const focusedWorkspace = isManager && !invoiceController && (page === "simplified"
    || page === "my_schedule" || (page === "wo_detail" && ["simplified", "my_schedule"].includes(workOrderReturnPage || ""))
    || (page === "billing" && focusedBilling));
  const sideItems = useMemo(() => buildPortalNavigationItems({
    invoiceController,
    isManager,
    isVaCoordinator,
    canInvoice: currentUser?.canInvoice,
    canLeadTeam: currentUser?.canLeadTeam,
    canManageTeam: currentUser?.canManageTeam,
    counts: {
      capital: capitalCount || null,
      contractorActive: contractorActiveBadge,
      contractorAttention: contractorAttentionBadge,
      contractorInvoice: contractorInvoiceBadge,
      history: historyCount || null,
      open: openCount,
      pendingApproval: pendAppr || null,
      staffWork: navigationSummary?.staffWorkCount || null,
    },
  }), [invoiceController, isManager, isVaCoordinator, openCount, capitalCount, pendAppr, historyCount, contractorActiveBadge, contractorAttentionBadge, contractorInvoiceBadge, currentUser?.canInvoice, currentUser?.canLeadTeam, currentUser?.canManageTeam, navigationSummary?.staffWorkCount]);
  const bottomNavItems = useMemo(
    () => buildBottomNavigationItems(sideItems, navigationRole),
    [navigationRole, sideItems],
  );

  useEffect(() => {
    if (page !== "va_teams") return;
    setSelectedWO(null);
    setSelectedInvoice(null);
    setSelectedBillingInvoice(null);
    setModal(null);
    setPage("dashboard");
  }, [page, setSelectedInvoice]);

  useEffect(() => {
    if (!isVaCoordinator || page === "work_orders" || page === "wo_detail") return;
    setSelectedWO(null);
    setSelectedInvoice(null);
    setSelectedBillingInvoice(null);
    setModal(null);
    setPage("work_orders");
  }, [isVaCoordinator, page, setSelectedInvoice]);

  const sensitiveShellIdentity = useRef<string | null>(null);
  useEffect(() => {
    const identity = isAuthenticated ? JSON.stringify(directoryScopeKey(currentUser)) : null;
    if (sensitiveShellIdentity.current === identity) return;
    sensitiveShellIdentity.current = identity;
    // Clear transient form memory as well as the separately fenced storage.
    // Do not reset live query caches or change authentication persistence here.
    setModal(null); setLogoutConfirmation(false); setLightbox(null); setDrawerOpen(false);
    setBillingDraftToEdit(null); setBillingSourceToStart(null); setBillingWorkOrderToStart(null);
    setResumeDraft(null); setNoteText(""); setReassignTarget(""); setRejectWorkOrderReason("");
    setStartNotesInput(""); setPauseNotesInput(""); setPauseReasonInput(""); setPausePartsList([]);
    setAssetMakeInput(""); setAssetModelInput(""); setAssetSerialInput(""); setAssetYearInput("");
    setResolutionInput(""); setResolutionNotesInput(""); setEditWoForm(EMPTY_EDIT_WO);
    setAdministrativeTransferDirty(false); resetReopenForm(); resetNewInv();
  }, [currentUser, isAuthenticated, resetNewInv, resetReopenForm]);

  // ===============================================================
  //  LOGIN
  // ===============================================================
  // ===============================================================
  //  APP SHELL
  // ===============================================================
  const pageTitle = portalPageTitle(page, {
    isManager,
    selectedWorkOrderTitle: selectedWO ? woData?.id : null,
  });
  const isWorkOrderPageTitle = Boolean(
    selectedWO
    && woData?.id
    && (page === "work_orders" || page === "wo_detail"),
  );

  // =====  // ===============================================================
  //  LAYOUT
  // ===============================================================
  return (
    <DirectoryScopeProvider key={JSON.stringify(directoryScopeKey(currentUser))} actor={currentUser}>
    <div className="app-root" style={{ display: "flex", minHeight: "100vh", fontFamily: "var(--font-inter), system-ui, sans-serif", fontSize: 13, color: T.ink, background: T.bg, position: "relative" }}>
      <style>{CSS}</style>
      <ClientDiagnostics portalView={page} />

      {drawerOpen && <>
      <div
        className="mobile-only-cards"
        aria-hidden="true"
        onClick={() => closeMobileDrawer()}
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(31,30,28,0.45)",
          zIndex: 200,
        }}
      />

      <div
        ref={drawerPanelRef}
        className="mobile-only-cards mobile-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Navigation menu"
        tabIndex={-1}
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          bottom: 0,
          width: "72vw",
          maxWidth: 280,
          background: T.sidebar,
          zIndex: 201,
          transform: "translateX(0)",
          display: "flex",
          flexDirection: "column",
          boxShadow: "4px 0 24px rgba(31,30,28,0.18)",
          borderRadius: "0 20px 20px 0",
        }}
      >
        <button
          ref={drawerCloseButtonRef}
          onClick={() => closeMobileDrawer()}
          aria-label="Close menu"
          style={{
            position: "absolute",
            top: 16,
            right: 16,
            width: 32,
            height: 32,
            borderRadius: "50%",
            background: "rgba(250,247,242,0.08)",
            border: "none",
            color: T.sidebarText,
            fontSize: 18,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          ×
        </button>
        <div style={{ padding: "22px 20px 18px", borderBottom: "1px solid rgba(250,247,242,0.06)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, paddingRight: 34 }}>
            <div style={{ width: 40, height: 40, borderRadius: 10, background: "#fff", display: "flex", alignItems: "center", justifyContent: "center", padding: 5, boxSizing: "border-box", flexShrink: 0 }}>
              {imageErrors.sidebarLogo ? (
                <div style={{ width: 36, height: 36, background: T.accent, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "var(--font-instrument-serif), serif", fontSize: 18, letterSpacing: -0.5 }}>P1</div>
              ) : (
                <Image
                  src="/p1-pros-logo.jpeg"
                  alt="P1 Pros"
                  width={1523}
                  height={1452}
                  style={{ width: 30, height: "auto", objectFit: "contain", display: "block" }}
                  onError={() => setImageErrors(prev => ({ ...prev, sidebarLogo: true }))}
                />
              )}
            </div>
            <div>
              <div className="display" style={{ fontSize: 18, color: T.bg, letterSpacing: -0.3, lineHeight: 1 }}>P1 Service</div>
              <div style={{ fontSize: 10, color: T.sidebarText, letterSpacing: 0.8, textTransform: "uppercase", marginTop: 3 }}>Operations</div>
            </div>
          </div>
        </div>
        <PortalNavigation items={sideItems} selectedPage={page} onNavigate={destination => {
          nav(destination);
          if (focusedWorkspace && destination === "billing") setFocusedBilling(true);
          closeMobileDrawer();
        }} />
        <div style={{ borderTop: "1px solid rgba(250,247,242,0.06)", padding: "14px 0 10px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 16px 12px" }}>
            <Avatar initials={currentUser.initials} color={currentUser.color} size={34} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, color: T.bg, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{currentUser.name}</div>
              <div style={{ fontSize: 10, color: T.sidebarText }}>{currentUser.title || currentUser.company}</div>
            </div>
          </div>
          {isManager && !invoiceController && (
            <button
              onClick={() => {
                setModal("addressBook");
                closeMobileDrawer(false);
              }}
              style={{
                width: "calc(100% - 20px)",
                margin: "0 10px 8px 10px",
                padding: 12,
                borderRadius: 10,
                border: "1px solid rgba(250,247,242,0.12)",
                background: "transparent",
                color: T.sidebarText,
                fontSize: 13,
                fontWeight: 500,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              Address book
            </button>
          )}
          <button
            onClick={() => {
              setModal("manageAccount");
              closeMobileDrawer(false);
            }}
            style={{
              width: "calc(100% - 20px)",
              margin: "0 10px 8px 10px",
              padding: 12,
              borderRadius: 10,
              border: "1px solid rgba(250,247,242,0.12)",
              background: "transparent",
              color: T.sidebarText,
              fontSize: 13,
              fontWeight: 500,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            Manage Account
          </button>
          <button
            onClick={async () => {
              closeMobileDrawer(false);
              await handleLogout();
            }}
            disabled={logoutLoading}
            style={{
              width: "calc(100% - 20px)",
              margin: "0 10px 10px 10px",
              padding: 12,
              borderRadius: 10,
              border: "1px solid rgba(250,247,242,0.12)",
              background: "transparent",
              color: T.sidebarText,
              fontSize: 13,
              fontWeight: 500,
              cursor: logoutLoading ? "default" : "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              fontFamily: "inherit",
              opacity: logoutLoading ? 0.7 : 1,
            }}
          >
            {logoutLoading
              ? <><BtnSpinnerDark />Signing out...</>
              : <><Ico d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" size={15} color={T.sidebarText} />Sign out</>
            }
          </button>
        </div>
      </div>
      </>}

      {/* Sidebar */}
      <div className="desktop-sidebar" inert={drawerOpen ? true : undefined} aria-hidden={drawerOpen || undefined} style={{ width: 232, background: T.sidebar, color: T.sidebarText, display: "flex", flexDirection: "column", flexShrink: 0, position: "fixed", top: 0, left: 0, bottom: 0, zIndex: 30 }}>
        <div style={{ padding: "22px 20px 18px", borderBottom: "1px solid rgba(250,247,242,0.06)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 40, height: 40, borderRadius: 10, background: "#fff", display: "flex", alignItems: "center", justifyContent: "center", padding: 5, boxSizing: "border-box", flexShrink: 0 }}>
              {imageErrors.sidebarLogo ? (
                <div style={{ width: 36, height: 36, background: T.accent, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "var(--font-instrument-serif), serif", fontSize: 18, letterSpacing: -0.5 }}>P1</div>
              ) : (
                <Image
                  src="/p1-pros-logo.jpeg"
                  alt="P1 Pros"
                  width={1523}
                  height={1452}
                  style={{ width: 30, height: "auto", objectFit: "contain", display: "block" }}
                  onError={() => setImageErrors(prev => ({ ...prev, sidebarLogo: true }))}
                />
              )}
            </div>
            <div>
              <div className="display" style={{ fontSize: 18, color: T.bg, letterSpacing: -0.3, lineHeight: 1 }}>P1 Service</div>
              <div style={{ fontSize: 10, color: T.sidebarText, letterSpacing: 0.8, textTransform: "uppercase", marginTop: 3 }}>{currentUser.role === "manager" ? "Operations" : currentUser.role === "dispatcher" ? "Dispatch" : currentUser.role === "back_office" ? "Back office" : isVaCoordinator ? VA_COORDINATOR_LABEL : "Contractor"}</div>
            </div>
          </div>
        </div>
        <PortalNavigation items={sideItems} selectedPage={page} onNavigate={destination => {
          nav(destination);
          if (focusedWorkspace && destination === "billing") setFocusedBilling(true);
        }} />
        <div style={{ padding: 16, borderTop: "1px solid rgba(250,247,242,0.06)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
            <Avatar initials={currentUser.initials} color={currentUser.color} size={32} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, color: T.bg, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{currentUser.name}</div>
              <div style={{ fontSize: 10, color: T.sidebarText }}>{currentUser.title || currentUser.company}</div>
            </div>
          </div>
          {isManager && !invoiceController && (
            <button
              onClick={() => setModal("addressBook")}
              style={{
                width: "100%",
                padding: 8,
                borderRadius: 8,
                border: `1px solid rgba(250,247,242,0.1)`,
                background: "transparent",
                color: T.sidebarText,
                fontSize: 11,
                fontWeight: 500,
                cursor: "pointer",
                fontFamily: "inherit",
                marginBottom: 6,
              }}
            >
              Address book
            </button>
          )}
          <button
            onClick={() => setModal("manageAccount")}
            style={{
              width: "100%",
              padding: 8,
              borderRadius: 8,
              border: `1px solid rgba(250,247,242,0.1)`,
              background: "transparent",
              color: T.sidebarText,
              fontSize: 11,
              fontWeight: 500,
              cursor: "pointer",
              fontFamily: "inherit",
              marginBottom: 6,
            }}
          >
            Manage Account
          </button>
          <button
            onClick={handleLogout}
            disabled={logoutLoading}
            style={{
              width: "100%",
              padding: 8,
              borderRadius: 8,
              border: "1px solid rgba(250,247,242,0.1)",
              background: "transparent",
              color: T.sidebarText,
              fontSize: 11,
              fontWeight: 500,
              cursor: logoutLoading ? "default" : "pointer",
              fontFamily: "inherit",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            {logoutLoading
              ? <><BtnSpinnerDark />Signing out...</>
              : "Sign out"
            }
          </button>
        </div>
      </div>

      {/* Mobile bottom nav */}
      <div className="mobile-bottom-nav" inert={drawerOpen ? true : undefined} aria-hidden={drawerOpen || undefined} style={{ display: "none", position: "fixed", bottom: 0, left: 0, right: 0, background: T.sidebar, zIndex: 40, borderTop: "1px solid rgba(250,247,242,0.08)", padding: "6px 8px env(safe-area-inset-bottom, 8px)" }}>
        {bottomNavItems.map(item => (
          <button key={item.id} onClick={() => nav(item.id)} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "8px 0", gap: 3, cursor: "pointer", color: page === item.id ? T.accent : T.sidebarText, background: "none", border: "none", fontFamily: "inherit" }}>
            <div style={{ width: 4, height: 4, borderRadius: "50%", background: page === item.id ? T.accent : "transparent", marginBottom: 2 }} />
            <Ico d={item.icon} size={22} color={page === item.id ? T.accent : T.sidebarText} />
            <span className="flex items-center gap-1" style={{ fontSize: 9, fontWeight: page === item.id ? 600 : 400, color: page === item.id ? T.accent : T.sidebarText }}>{item.id === "my_schedule" ? "Schedule" : item.label.split(" ")[0]}{item.beta && <BetaBadge />}</span>
          </button>
        ))}
      </div>

      {/* Main */}
      <div className="main-wrap" inert={drawerOpen ? true : undefined} aria-hidden={drawerOpen || undefined} style={{ flex: "0 0 calc(100% - 232px)", marginLeft: 232, display: "flex", flexDirection: "column", minHeight: "100vh" }}>
        {/* Topbar */}
        <div className="topbar-shell" style={{ padding: "20px 28px", borderBottom: `1px solid ${T.borderSoft}`, background: T.bg, display: "flex", alignItems: "center", justifyContent: "space-between", position: "sticky", top: 0, zIndex: 20 }}>
          <div className="desktop-only-header" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
            <div>
              <div className={`display topbar-title${isWorkOrderPageTitle ? " work-order-page-title" : ""}`} style={{ fontSize: 28, color: T.ink, letterSpacing: isWorkOrderPageTitle ? -0.2 : -0.5, lineHeight: 1 }}>{pageTitle}</div>
              <div style={{ fontSize: 12, color: T.muted, marginTop: 4 }}>{isManager ? dateLong() : currentUser.company}</div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" onClick={refreshPortal} className="btn-soft" aria-label="Refresh portal" title="Refresh portal" style={{ width: 40, height: 40, minHeight: 40, padding: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Ico d="M20 6v5h-5M4 18v-5h5M6.1 9A7 7 0 0 1 18.5 7M17.9 15A7 7 0 0 1 5.5 17" size={17} color={T.ink} />
              </button>
              {isManager && !invoiceController && (
                <>
                <button
                  type="button"
                  onClick={openUnreadStaffWork}
                  aria-label={`Open unread staff work${staffUnreadCount ? `, ${staffUnreadCount} unread` : ""}`}
                  title="Unread updates"
                  className="btn-soft"
                  style={{ width: 40, height: 40, padding: 0, position: "relative", display: "flex", alignItems: "center", justifyContent: "center" }}
                >
                  <Ico d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" size={17} color={T.ink} />
                  {staffUnreadCount !== null && staffUnreadCount > 0 && (
                    <span style={{ position: "absolute", top: -5, right: -5, minWidth: 18, height: 18, padding: "0 5px", borderRadius: 10, background: T.accent, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 9, fontWeight: 800 }}>
                      {staffUnreadCount > 99 ? "99+" : staffUnreadCount}
                    </span>
                  )}
                </button>
                {!focusedWorkspace && <>
                  <button onClick={doAutoAssign} className="btn-soft">Auto-dispatch</button>
                  <button onClick={() => setModal("newWO")} className="btn-primary">+ Create Work Order</button>
                </>}
                </>
              )}
            </div>
          </div>
          <div className="mobile-only-header">
            <div className="mobile-header-top">
              <button
                ref={drawerOpenButtonRef}
                onClick={() => setDrawerOpen(true)}
                aria-label="Open menu"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 10,
                  background: T.bgWarm,
                  border: `1px solid ${T.border}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                  <rect x="0" y="3" width="18" height="2" rx="1" fill={T.ink} />
                  <rect x="0" y="8" width="18" height="2" rx="1" fill={T.ink} />
                  <rect x="0" y="13" width="18" height="2" rx="1" fill={T.ink} />
                </svg>
              </button>
              <div className="mobile-header-title">
                <div className={`display${isWorkOrderPageTitle ? " work-order-page-title" : ""}`} style={{ fontSize: 22, color: T.ink, letterSpacing: isWorkOrderPageTitle ? -0.1 : -0.3, lineHeight: 1 }}>{pageTitle}</div>
                <div style={{ fontSize: 11, color: T.muted, marginTop: 4 }}>{isManager ? dateLong() : currentUser.company}</div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  type="button"
                  onClick={refreshPortal}
                  aria-label="Refresh portal"
                  title="Refresh portal"
                  style={{ width: 40, height: 40, borderRadius: 10, border: `1px solid ${T.border}`, background: T.bgWarm, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
                >
                  <Ico d="M20 6v5h-5M4 18v-5h5M6.1 9A7 7 0 0 1 18.5 7M17.9 15A7 7 0 0 1 5.5 17" size={17} color={T.ink} />
                </button>
                {isManager && !invoiceController && (
                  <button
                  type="button"
                  onClick={openUnreadStaffWork}
                  aria-label={`Open unread staff work${staffUnreadCount ? `, ${staffUnreadCount} unread` : ""}`}
                  style={{ width: 40, height: 40, borderRadius: 10, border: `1px solid ${T.border}`, background: T.bgWarm, position: "relative", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
                >
                  <Ico d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" size={17} color={T.ink} />
                  {staffUnreadCount !== null && staffUnreadCount > 0 && (
                    <span style={{ position: "absolute", top: -5, right: -5, minWidth: 18, height: 18, padding: "0 5px", borderRadius: 10, background: T.accent, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 9, fontWeight: 800 }}>
                      {staffUnreadCount > 99 ? "99+" : staffUnreadCount}
                    </span>
                  )}
                  </button>
                )}
              </div>
            </div>
            {isManager && !invoiceController && !focusedWorkspace && (
              <div className="mobile-header-actions">
                <button onClick={doAutoAssign} className="btn-soft">Auto-dispatch</button>
                <button onClick={() => setModal("newWO")} className="btn-primary">+ Create Work Order</button>
              </div>
            )}
          </div>
        </div>

        <div
          className="pull-refresh-indicator"
          role="status"
          aria-live="polite"
          style={{
            height: isRefreshing ? 44 : Math.min(44, pullDistance),
            transition: pullDistance > 0 ? "none" : "height 160ms ease",
          }}
        >
          {isRefreshing
            ? "Refreshing portal…"
            : pullDistance >= 64
              ? "Release to refresh"
              : pullDistance > 0
                ? "Pull to refresh"
                : ""}
        </div>

        <div
          ref={contentScrollRef}
          className="content-pad"
          onTouchStart={handlePullStart}
          onTouchMove={handlePullMove}
          onTouchEnd={handlePullEnd}
          onTouchCancel={handlePullEnd}
          onScroll={(event: any) => {
            if (typeof window === "undefined") return;
            schedulePortalScrollPersistence(event.currentTarget.scrollTop);
          }}
          style={{ flex: 1, overflowY: "auto", overflowX: "hidden", padding: 28, paddingBottom: 80 }}
        >
          {isManager && !invoiceController && <CapitalReviewAlertBanner onReview={() => setPage("staff_work")} />}
          {currentUser.role === "contractor" && <ContractorPriorityAlerts key={currentUser.id} onOpen={workOrderId => {
            setWorkOrderReturnPage(page); setSelectedWO(workOrderId); setAiNote(null); setPage("wo_detail");
          }} />}
          <Dashboard
            page={page}
            isManager={isManager}
            workOrders={dashboardWorkOrders}
            p1Unassigned={p1Unassigned}
            slaBreached={slaBreached}
            nav={nav}
            onViewUnassigned={openUnassignedWorkOrders}
            doAutoAssign={doAutoAssign}
            invoices={invoices}
            currentUser={currentUser}
            getUser={getUser}
            setSelectedWO={setSelectedWO}
            setAiNote={setAiNote}
            setPage={setPage}
            search={search}
            setSearch={setSearch}
            woParts={woParts}
          />

          {!invoiceController && (
            <SimplifiedWorkspace
              active={page === "simplified"}
              currentUser={currentUser}
              isManager={isManager}
              onOpenWorkOrder={(workOrderId: string) => {
                setWorkOrderReturnPage("simplified");
                setSelectedWO(workOrderId);
                setAiNote(null);
                setPage("wo_detail");
              }}
              onOpenInvoices={() => { nav("billing"); setFocusedBilling(true); }}
            />
          )}

          {!invoiceController && (
            <MySchedule
              active={page === "my_schedule"}
              currentUser={currentUser}
              isManager={isManager}
              onOpenWorkOrder={(workOrderId: string) => {
                setWorkOrderReturnPage("my_schedule");
                setSelectedWO(workOrderId);
                setAiNote(null);
                setPage("wo_detail");
              }}
            />
          )}

          {page === "staff_work" && isManager && !invoiceController && (
            <CapitalReviewInbox onOpenWorkOrder={(workOrderId: string) => {
              setWorkOrderReturnPage("staff_work"); setSelectedWO(workOrderId); setAiNote(null); setPage("wo_detail");
            }} />
          )}
          {page === "staff_work" && isManager && !invoiceController && (
            <ReceivingDispatchQueue profile={currentUser} onOpenWorkOrder={(workOrderId: string) => {
              setWorkOrderReturnPage("staff_work");
              setSelectedWO(workOrderId);
              setAiNote(null);
              setPage("wo_detail");
            }} />
          )}

          {isManager && !invoiceController && (
            <StaffWorkHub
              page={page}
              rows={staffWorkRows}
              filter={staffWorkFilter}
              setFilter={setStaffWorkFilter}
                currentUserId={currentUser?.id || ""}
              summaryCounts={typeof navigationSummary?.staffWorkCount === "number"
                && typeof navigationSummary.staffUnreadCount === "number"
                && typeof navigationSummary.myTodoCount === "number"
                && typeof navigationSummary.readyToBillCount === "number" ? {
                all: navigationSummary.staffWorkCount,
                unread: navigationSummary.staffUnreadCount,
                todo: navigationSummary.myTodoCount,
                ready: navigationSummary.readyToBillCount,
              } : undefined}
              busyWorkOrderId={staffWorkBusyId}
              onOpenWorkOrder={openStaffWorkOrder}
              onAddTodo={(workOrderId: string) => void runStaffWorkAction(
                workOrderId,
                () => addStaffWorkTodo(workOrderId),
                "Added to your to-do list",
              )}
              onCompleteTodo={(workOrderId: string) => void runStaffWorkAction(
                workOrderId,
                () => completeStaffWorkTodo(workOrderId),
                "To-do completed",
              )}
              onTransferTodo={(workOrderId: string, ownerId: string) => void runStaffWorkAction(
                workOrderId,
                () => transferStaffWorkTodo(workOrderId, ownerId),
                "To-do owner updated",
              )}
              onOpenBilling={(workOrderId: string) => openBillingForWorkOrder(workOrderId)}
            />
          )}

          <WorkOrderList
            key={workOrderStoreView
              ? `store-${workOrderStoreView.requestId}`
              : "work-orders"}
            page={page}
            selectedWO={selectedWO}
            search={search}
            setSearch={setSearch}
            isManager={isManager}
            currentUser={currentUser}
            filterC={filterC}
            setFilterC={setFilterC}
            filterP={filterP}
            setFilterP={setFilterP}
            filterStatus={filterStatus}
            setFilterStatus={setFilterStatus}
            filteredWOs={filteredWOs}
            slaLabel={slaLabel}
            slaNow={slaTick}
            setSelectedWO={setSelectedWO}
            setAiNote={setAiNote}
            setPage={setPage}
            getUser={getUser}
            storeView={workOrderStoreView}
            onClearStoreView={() => setWorkOrderStoreView(null)}
          />

          <CapitalProjects page={page} isManager={isManager} setSelectedWO={setSelectedWO} setPage={setPage} setAiNote={setAiNote} />

          <MyJobs page={page} isManager={isManager} myWOs={myWOs} currentUser={currentUser} activeStatuses={activeStatuses} slaLabel={slaLabel} setSelectedWO={setSelectedWO} setPage={setPage} setAiNote={setAiNote} woParts={woParts} />

          <SubDispatchView page={page} currentUser={currentUser} workOrders={maskedWorkOrders} setSelectedWO={setSelectedWO} setPage={setPage} setAiNote={setAiNote} doAssign={doAssign} doReassign={doReassign} doSetTechnician={doSetTechnician} doAssignPortalTechnician={doAssignPortalTechnician} getUser={getUser} loadingStates={loadingStates} />

          <InvoiceList page={page} selectedInvoice={selectedInvoice} invTab={invTab} setInvTab={setInvTab} isManager={isManager} invoices={invoices} currentUser={currentUser} setSelectedInvoice={setSelectedInvoice} getUser={getUser} fmt={fmt} doBatchReviewInvoices={doBatchReviewInvoices} onEditRejected={openCreateInvoice} />

          <InvoiceDetail
            key={`invoice-detail:${currentUser.id}:${selectedInvoice || ""}`}
            page={page}
            selectedInvoice={selectedInvoice}
            invoices={invoiceDetailRows}
            billingInvoices={billingInvoices}
            workOrders={invoiceDetailWorkOrders}
            isManager={isManager}
            currentUser={currentUser}
            getUser={getUser}
            setSelectedInvoice={setSelectedInvoice}
            onBack={() => {
              if (!returnToWorkflowWorkOrder()) setSelectedInvoice(null);
            }}
            backLabel={workflowReturn?.workOrderId
              ? `Back to ${workflowReturn.workOrderId}`
              : "Back to invoices"}
            onOpenBillingInvoice={(invoice: any) => {
              setSelectedInvoice(null);
              setSelectedBillingInvoice(invoice.id);
              setPage("billing");
            }}
            onEditRejected={openCreateInvoice}
            doApproveInvoice={doApproveInvoice}
            doMarkPaid={doMarkPaid}
            doDownloadInvoice={doDownloadInvoice}
            doDeleteInvoice={doDeleteInvoice}
            doRejectInvoice={doRejectInvoice}
            doRetractInvoiceRejection={doRetractInvoiceRejection}
            doCorrectInvoiceTotal={doCorrectInvoiceTotal}
            doPlaceInvoicePaymentHold={doPlaceInvoicePaymentHold}
            doReleaseInvoicePaymentHold={doReleaseInvoicePaymentHold}
            pdfBusy={pdfBusy}
            fmt={fmt}
            loadingStates={loadingStates}
          />

          {isManager && !invoiceController && page === "billing" && !selectedBillingInvoice && (
            <BillingInvoiceList
              onProfitCalculatorHostChange={setBillingPageCalculatorHost}
              focused={focusedBilling}
              onBackToSimplified={() => nav("simplified")}
              page={page}
              currentUser={currentUser}
              invoices={billingInvoices}
              contractorInvoices={invoices}
              readyWorkOrders={billingReadyWorkOrders}
              setSelectedBillingInvoice={setSelectedBillingInvoice}
              onCreate={() => {
                setBillingDraftToEdit(null);
                setBillingSourceToStart(null);
                setBillingWorkOrderToStart(null);
                setModal("createBillingInvoice");
              }}
              onCreateFromApproved={(invoice: any) => {
                setBillingDraftToEdit(null);
                setBillingSourceToStart(invoice.id);
                setBillingWorkOrderToStart(null);
                setModal("createBillingInvoice");
              }}
              onCreateFromWorkOrder={(workOrder: any) => openBillingForWorkOrder(workOrder.id)}
              onOpenReadyInvoice={(invoice: any) => setSelectedBillingInvoice(invoice.id)}
              fmt={fmt}
              fire={fire}
            />
          )}

          {isManager && !invoiceController && page === "billing" && selectedBillingInvoice && (
            <BillingInvoiceDetail
              key={`billing-invoice-detail:${currentUser.id}:${selectedBillingInvoice || ""}`}
              invoice={selectedBillingInvoiceData}
              workOrder={selectedBillingInvoiceData?.wot
                ? selectedBillingWorkOrder
                : null}
              onBack={() => {
                if (!returnToWorkflowWorkOrder()) setSelectedBillingInvoice(null);
              }}
              backLabel={workflowReturn?.workOrderId
                ? `Back to ${workflowReturn.workOrderId}`
                : "Back to billing"}
              onEdit={async () => {
                if (
                  !selectedBillingInvoiceData
                  || !["draft", "submitted"].includes(selectedBillingInvoiceData.state)
                  || selectedBillingInvoiceData.qboInvoiceId
                  || selectedBillingInvoiceData.qboSyncedAt
                ) return;
                const sequence = ++invoiceOpenSequence.current;
                try {
                  const complete = await loadCompleteInvoice(selectedBillingInvoiceData.id, "edit", true);
                  if (sequence !== invoiceOpenSequence.current) return;
                  setBillingDraftToEdit(complete);
                  setBillingSourceToStart(null);
                  setBillingWorkOrderToStart(null);
                  setModal("createBillingInvoice");
                } catch (error) { fire(`Invoice could not be opened: ${safeErrorMessage(error)}`); }
              }}
              onOpenRevision={async (invoiceId: string) => {
                const complete = await loadCompleteInvoice(invoiceId, "edit", true);
                setBillingDraftToEdit(complete); setBillingSourceToStart(null); setBillingWorkOrderToStart(null);
                setSelectedBillingInvoice(invoiceId); setModal("createBillingInvoice");
              }}
              onDownloadPdf={() => selectedBillingInvoiceData && doDownloadBillingInvoice(selectedBillingInvoiceData)}
              onOpenAttachments={() => {
                const id = selectedBillingInvoiceData?.wot;
                if (!id) return;
                setAttachmentTarget(id);
                setWorkOrderReturnPage("billing");
                setSelectedWO(id);
                setAiNote(null);
                setPage("wo_detail");
              }}
              onDownloadCsv={() => selectedBillingInvoiceData && doDownloadBillingInvoiceCsv(selectedBillingInvoiceData)}
              onMarkBilled={() => selectedBillingInvoiceData && doMarkBillingInvoiceBilled(selectedBillingInvoiceData)}
              onMarkReady={() => selectedBillingInvoiceData && doMarkBillingInvoiceReady(selectedBillingInvoiceData)}
              onSetNteApprovalWait={(waiting: boolean) => selectedBillingInvoiceData
                && doSetBillingInvoiceNteWait(selectedBillingInvoiceData, waiting)}
              onDelete={() => selectedBillingInvoiceData && doDeleteBillingInvoice(selectedBillingInvoiceData)}
              onOpenContractorInvoice={(invoice: any) => { setSelectedBillingInvoice(null); setSelectedInvoice(invoice.id); setPage("invoices"); }}
              currentUser={currentUser}
              fmt={fmt}
            />
          )}

          <ContractorList
            page={page}
            isManager={isManager}
            nav={nav}
            setFilterC={setFilterC}
            fire={fire}
          />


          {isManager && !invoiceController && (
            <StaffContractorPreview
              page={page}
              onOpenWorkOrder={(workOrderId: string) => {
                setWorkOrderReturnPage("contractor_preview");
                setSelectedInvoice(null);
                setSelectedBillingInvoice(null);
                setSelectedWO(workOrderId);
                setAiNote(null);
                setPage("work_orders");
              }}
            />
          )}

          <HistoryView
            page={page}
            isManager={isManager}
            currentUser={currentUser}
            canReopen={isManager && !invoiceController}
            onRequestReopen={requestReopen}
            selectedWO={selectedWO}
            histFrom={histFrom}
            setHistFrom={setHistFrom}
            histTo={histTo}
            setHistTo={setHistTo}
            histSearch={histSearch}
            setHistSearch={setHistSearch}
            histContractor={histContractor}
            setHistContractor={setHistContractor}
            histReso={histReso}
            setHistReso={setHistReso}
            invoices={invoices}
            closedWOs={closedWOs}
            setSelectedWO={setSelectedWO}
            setAiNote={setAiNote}
            getUser={getUser}
            fmt={fmt}
          />

          {page === "wo_detail" && selectedWO && !woData && selectedWorkOrderIsLoading && (
            <div className="card" role="status" style={{ padding: "28px 20px", color: T.muted, textAlign: "center" }}>
              Loading work order...
            </div>
          )}

          {page === "wo_detail" && selectedWO && !woData && selectedWorkOrderIsError && (
            <div className="card" role="alert" style={{ padding: "24px 20px", textAlign: "center" }}>
              <div style={{ color: T.ink, fontWeight: 700, marginBottom: 6 }}>Work order could not load</div>
              <div style={{ color: T.muted, fontSize: 12, marginBottom: 14 }}>
                Retry the secure connection to open this work order.
              </div>
              <button
                type="button"
                className="btn-soft"
                onClick={() => void refetchSelectedWorkOrder()}
                disabled={selectedWorkOrderIsFetching}
              >
                {selectedWorkOrderIsFetching ? "Retrying..." : "Retry"}
              </button>
            </div>
          )}

          <WorkOrderDetail
            focused={workOrderReturnPage === "simplified" || workOrderReturnPage === "my_schedule" || (workOrderReturnPage === "billing" && focusedBilling)}
            attachmentTarget={attachmentTarget}
            onAttachmentsFocused={() => setAttachmentTarget(null)}
            key={`work-order-detail:${currentUser.id}:${selectedWO || ""}`}
            page={page}
            selectedWO={selectedWO}
            woData={woData}
            isVaCoordinator={isVaCoordinator}
            workOrders={maskedWorkOrders}
            invoices={isVaCoordinator ? [] : invoices}
            billingInvoices={isVaCoordinator ? [] : billingInvoices}
            vaAttachmentPaths={(vaAttachmentsQuery.data || []).map(attachment => attachment.storagePath)}
            vaNotesReadState={isVaCoordinator ? {
              pending: vaTechnicianNotesQuery.isPending, failed: vaTechnicianNotesQuery.isError,
              fetching: vaTechnicianNotesQuery.isFetching, hasData: vaTechnicianNotesQuery.data !== undefined,
              retry: vaTechnicianNotesQuery.refetch,
            } : undefined}
            vaPhotosReadState={isVaCoordinator ? {
              pending: vaAttachmentsQuery.isPending, failed: vaAttachmentsQuery.isError,
              fetching: vaAttachmentsQuery.isFetching, hasData: vaAttachmentsQuery.data !== undefined,
              retry: vaAttachmentsQuery.refetch,
            } : undefined}
            onMarkVaNoteCopiedToSevenEleven={markVaNoteCopiedToSevenEleven}
            onPostVaSevenElevenUpdate={vaSevenElevenUpdate.postUpdate}
            vaSevenElevenUpdatePosting={vaSevenElevenUpdate.isPosting}
            modal={modal}
            isManager={isManager}
            setSelectedWO={setSelectedWO}
            onBackFromWorkOrder={backFromWorkOrder}
            onViewStoreWorkOrders={openStoreWorkOrders}
            setSelectedInvoice={setSelectedInvoice}
            onOpenContractorInvoice={openContractorInvoiceFromWorkOrder}
            setAiNote={setAiNote}
            setPage={setPage}
            slaLabel={slaLabel}
            slaRemaining={slaRemaining}
            fmt={fmt}
            getUser={getUser}
            doAssign={doAssign}
            doStraightToBilling={handleStraightToBilling}
            setReassignTarget={setReassignTarget}
            setModal={setModal}
            doCapitalFlag={doCapitalFlag}
            doCapitalDecline={doCapitalDecline}
            doCapitalResume={doCapitalResume}
            doCapitalComplete={handleCapitalCompleted}
            onOpenBillingForWorkOrder={openBillingFromWorkOrder}
            doMoveToInvoice={doMoveToInvoice}
            doFinishContractorInvoicing={doFinishContractorInvoicing}
            doApproveInvoice={doApproveInvoice}
            onApproveAndGoToBilling={approveInvoiceAndOpenBilling}
            doMarkPaid={doMarkPaid}
            doCloseWithoutInvoice={doCloseWithoutInvoice}
            onCloseReopenedFollowUp={async (snapshot, reason) => {
              const expectedUpdatedAt = await awaitCurrentWorkOrderVersion(snapshot.id, snapshot.updatedAt);
              if (!expectedUpdatedAt) { fire("Refresh the work order before closing its follow-up."); return false; }
              return doCloseReopenedFollowUp(snapshot.id, snapshot.workflowCycle,
                snapshot.contractorAssignmentVersion, expectedUpdatedAt, reason);
            }}
            onCloseOutWithoutInvoice={async snapshot => {
              // Do not promote a captured no-invoice snapshot to a later read
              // acknowledgment. The legacy command can auto-checkout visits;
              // this guided path must instead fail stale if anything changed.
              const expectedUpdatedAt = snapshot.updatedAt;
              if (!expectedUpdatedAt) { fire("Refresh the work order before closing it without billing."); return false; }
              const current = await loadWorkOrderById(snapshot.id);
              if (!noInvoiceCloseSnapshotMatches(current, snapshot)) {
                fire("This work order changed or is no longer eligible. Refresh and review it before closing without billing.");
                return false;
              }
              return doCloseWithoutInvoice(snapshot.id, snapshot.workflowCycle,
                snapshot.contractorAssignmentVersion, expectedUpdatedAt);
            }}
            onRequestReopen={requestReopen}
            doReturnCompletedToField={doReturnCompletedToField}
            doDownloadInvoice={doDownloadInvoice}
            doDeleteInvoice={doDeleteInvoice}
            doRejectInvoice={doRejectInvoice}
            doRetractInvoiceRejection={doRetractInvoiceRejection}
            openCreateInvoice={openCreateInvoice}
            onConvertQuote={async (payload: Record<string, unknown>, isCurrent: () => boolean = () => true, onAccepted?: () => void) => {
              if (!isCurrent()) return;
              if (woData?.id) rememberWorkOrderReturn(woData.id);
              return doConvertQuoteToBillingInvoice(payload, isCurrent, onAccepted);
            }}
            pdfBusy={pdfBusy}
            activityMenuId={activityMenuId}
            setActivityMenuId={setActivityMenuId}
            setPendingDelete={setPendingDelete}
            currentUser={currentUser}
            fire={fire}
            aiNote={aiNote}
            aiEnhancing={aiEnhancing}
            doAiEnhance={doAiEnhance}
            noteText={noteText}
            setNoteText={setNoteText}
            doPostNote={doPostNote}
            doSetTechnician={doSetTechnician}
            doAssignPortalTechnician={doAssignPortalTechnician}
            imageErrors={imageErrors}
            setImageErrors={setImageErrors}
            setLightbox={setLightbox}
            doAddPhotos={doAddPhotos}
            doRemovePhoto={doRemovePhoto}
            photoUploadItems={photoUploadItems[woData?.id || ""] || []}
            retryPhotoUploads={(operationIds?: readonly string[]) => retryPhotoUploads(woData.id, operationIds)}
            cancelPhotoUploads={(operationIds?: readonly string[]) => cancelPhotoUploads(woData.id, operationIds)}
            photoDeleteError={photoDeleteErrors[woData?.id || ""] || ""}
            retryPhotoDeletion={() => retryPhotoDeletion(woData.id)}
            doDeleteActivity={doDeleteActivity}
            doSetEta={doSetEta}
            doStartWork={doStartWork}
            doPauseWork={doPauseWork}
            doCloseComplete={doCloseComplete}
            doMarkSevenElevenSynced={doMarkSevenElevenSynced}
            doMarkContractorAttention={doMarkContractorAttention}
            doAcknowledgeContractorAttention={doAcknowledgeContractorAttention}
            startDateInput={startDateInput}
            setStartDateInput={setStartDateInput}
            startTimeInput={startTimeInput}
            setStartTimeInput={setStartTimeInput}
            pauseDateInput={pauseDateInput}
            setPauseDateInput={setPauseDateInput}
            pauseTimeInput={pauseTimeInput}
            setPauseTimeInput={setPauseTimeInput}
            loadingStates={loadingStates}
            woParts={woParts}
            doAddPart={doAddPart}
            doUpdatePart={doUpdatePart}
            doDeletePart={doDeletePart}
            doRequestP1PartOrder={doRequestP1PartOrder}
            doSetP1PartOrderStatus={doSetP1PartOrderStatus}
            staffTodo={selectedStaffTodo}
            staffTodoOwner={selectedStaffTodoOwner}
            staffMyTodoCount={staffMyTodoCount}
            staffTodoBusy={staffWorkBusyId === woData?.id}
            onAddStaffTodo={(workOrderId: string) => void runStaffWorkAction(
              workOrderId,
              () => addStaffWorkTodo(workOrderId),
              "Added to your to-do list",
            )}
            onCompleteStaffTodo={(workOrderId: string) => void runStaffWorkAction(
              workOrderId,
              () => completeStaffWorkTodo(workOrderId),
              "To-do completed",
            )}
            onTransferStaffTodo={(workOrderId: string, ownerId: string) => void runStaffWorkAction(
              workOrderId,
              () => transferStaffWorkTodo(workOrderId, ownerId),
              "To-do owner updated",
            )}
            onLoadMoreActivities={workOrderDetailsQuery.loadMoreActivities}
            paginationError={workOrderDetailsQuery.paginationError}
            onLoadMorePhotos={workOrderDetailsQuery.loadMorePhotos}
            onLoadMoreVisits={workOrderDetailsQuery.loadMoreVisits}
            loadingMoreActivities={workOrderDetailsQuery.loadingActivities}
            loadingMorePhotos={workOrderDetailsQuery.loadingPhotos}
            loadingMoreVisits={workOrderDetailsQuery.loadingVisits}
          />

          <div className="mobile-footer-spacer" style={{ display: "none" }} />
        </div>
      </div>


      {/* ===== MODALS ===== */}
      {modal === "newWO" && (
        <WorkOrderCreateForm
          onClose={() => setModal(null)}
          doCreateWO={doCreateWO}
          setSelectedWO={setSelectedWO}
          setPage={setPage}
          setAiNote={setAiNote}
          isManager={isManager}
        />
      )}
      {modal === "manageAccount" && currentUser && (
        <ManageAccountModal
          currentUser={currentUser}
          onClose={() => setModal(null)}
          fire={fire}
        />
      )}
      {modal === "setEta" && woData && (
        <Modal onRequestClose={shellDismissal.requestClose} dismissDisabled={modalLoading} title="Set ETA" width={400}>
          <div style={{ fontSize: 13, color: T.muted, marginBottom: 16 }}>When will you arrive at Store #{woData.store}?</div>
          <div style={{ display: "grid", gap: 14 }}>
            <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <Field label="Date"><DatePickerField value={etaDateInput} onChange={setEtaDateInput} /></Field>
              <Field label="Time"><TimePickerField value={etaTimeInput} onChange={setEtaTimeInput} /></Field>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 22, justifyContent: "flex-end" }}>
            <button onClick={() => shellDismissal.requestClose("cancel_button")} className="btn-soft">Cancel</button>
            <button
              onClick={async () => {
              setModalLoading(true);
              try {
              // Save a real ISO timestamp (column is timestamptz) using the
              // exact date + time the user picked — same pattern as Start
              // Work. The display layer formats this for humans on read.
              const dv = etaDateInput || dateTimeInputPartsInTimeZone(
                new Date(),
                timezoneForWorkOrder(woData),
              ).date;
              const t = etaTimeInput || "14:00";
              const eta = storeLocalDateTimeToIso(
                dv,
                t,
                timezoneForWorkOrder(woData),
              );
              const saved = await doSetEta(woData.id, eta);
              if (saved) setModal(null);
              } finally {
                setModalLoading(false);
              }
            }}
              disabled={modalLoading}
              className="btn-primary"
              style={modalActionStyle}
            >{modalLoading ? <><BtnSpinner />Setting...</> : "Set ETA"}</button>
          </div>
        </Modal>
      )}

      {modal === "reassign" && woData && (
        <Modal onRequestClose={shellDismissal.requestClose} dismissDisabled={modalLoading} title="Reassign work order" width={420}>
          <div className="reassign-copy" style={{ fontSize: 13, color: T.muted, marginBottom: 16 }}>
            Currently assigned to <span style={{ color: T.ink, fontWeight: 600 }}>{woData.contractor ? (getUser(woData.contractor)?.name || "-") : "Unassigned"}</span>. Pick a new contractor - the original SLA deadline is preserved.
          </div>
          <div role="note" style={{ padding: "10px 12px", marginBottom: 16, borderRadius: 10, border: "1px solid #F59E0B66", background: "#FFFBEB", color: "#92400E", fontSize: 11, lineHeight: 1.5 }}>
            {isCapitalWorkOrder(woData)
              ? <>The capital identity, approval state, and P1 capital quote stay on this work order. The former contractor loses portal access and is emailed automatically; resolve any open contractor invoices before reassigning.</>
              : <>Direct reassignment ends the current contractor&apos;s portal access and automatically emails them that the call was removed. If they performed work or may need to invoice, cancel and use <strong>Duplicate for reassignment</strong> so their original record remains available.</>}
          </div>
          <div className="reassign-picker">
            <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 8 }}>New contractor</div>
            <DirectorySelect aria-label="New contractor" domain="assignable_contractors" value={reassignTarget} emptyLabel="Choose a contractor…" disabled={modalLoading}
              excludedIds={[woData.contractor]} onChange={event => setReassignTarget(event.target.value)} />
          </div>
          {isManager && !invoiceController && reassignTarget && reassignTarget !== woData.contractor && (
            <AdministrativeTransferAction key={`${woData.id}-${reassignTarget}`} contractorId={reassignTarget} disabled={modalLoading} onDirtyChange={setAdministrativeTransferDirty}
              onTransfer={async (reason, confirmed) => {
                setModalLoading(true);
                try {
                  const changed = await doAdministrativeTransfer(woData.id, reassignTarget, reason, confirmed);
                  if (changed) { setModal(null); setReassignTarget(""); }
                  return changed;
                } finally { setModalLoading(false); }
              }} />
          )}
          <div className="reassign-actions" style={{ display: "flex", gap: 8, marginTop: 22, justifyContent: "flex-end" }}>
            <button disabled={modalLoading} onClick={() => shellDismissal.requestClose("cancel_button")} className="btn-soft">Cancel</button>
            <button
              onClick={async () => {
                if (!reassignTarget || reassignTarget === woData.contractor) return;
                setModalLoading(true);
                try {
                  const changed = await doReassign(woData.id, reassignTarget);
                  if (changed) {
                    setModal(null);
                    setReassignTarget("");
                  }
                } finally {
                  setModalLoading(false);
                }
              }}
              disabled={modalLoading}
              className="btn-primary"
              style={modalActionStyle}
            >{modalLoading ? <><BtnSpinner />Reassigning...</> : "Reassign"}</button>
          </div>
        </Modal>
      )}

      {modal === "unassign" && woData && (
        <Modal onRequestClose={shellDismissal.requestClose} dismissDisabled={modalLoading} title="Unassign work order" width={420}>
          <div style={{ fontSize: 13, color: T.muted, marginBottom: 20, lineHeight: 1.55 }}>
            {isCapitalLifecycleStage(woData)
              ? <>Unassign this capital work order? It will remain in its current <span style={{ color: T.violet, fontWeight: 600 }}>Capital</span> stage with no contractor.</>
              : isCapitalWorkOrder(woData)
                ? <>Unassign this capital work order? It will move to <span style={{ color: T.ink, fontWeight: 600 }}>Unassigned</span> while retaining its capital identity and approval state.</>
              : <>Unassign this work order? This will move it back to <span style={{ color: T.ink, fontWeight: 600 }}>Unassigned</span> and clear the contractor.</>}
          </div>
          <div role="note" style={{ padding: "10px 12px", marginTop: -8, marginBottom: 20, borderRadius: 10, border: "1px solid #F59E0B66", background: "#FFFBEB", color: "#92400E", fontSize: 11, lineHeight: 1.5 }}>
            {isCapitalWorkOrder(woData)
              ? <>The current contractor will lose portal access and receive an automatic removal email. The capital workflow and staff quote remain attached; resolve any open contractor invoices first.</>
              : <>The current contractor will lose portal access and receive an automatic removal email. If invoicing may still be needed, use <strong>Duplicate for reassignment</strong> instead.</>}
          </div>
          {isManager && !invoiceController && (
            <AdministrativeTransferAction key={`${woData.id}-unassign`} contractorId={null} disabled={modalLoading} onDirtyChange={setAdministrativeTransferDirty}
              onTransfer={async (reason, confirmed) => {
                setModalLoading(true);
                try {
                  const changed = await doAdministrativeTransfer(woData.id, null, reason, confirmed);
                  if (changed) setModal(null);
                  return changed;
                } finally { setModalLoading(false); }
              }} />
          )}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
            <button disabled={modalLoading} onClick={() => shellDismissal.requestClose("cancel_button")} className="btn-soft">Cancel</button>
            <button
              onClick={async () => {
                setModalLoading(true);
                try {
                  const changed = await doUnassign(woData.id);
                  if (changed) setModal(null);
                } finally {
                  setModalLoading(false);
                }
              }}
              disabled={modalLoading}
              className="btn-primary"
              style={modalActionStyle}
            >{modalLoading ? <><BtnSpinner />Unassigning...</> : "Unassign"}</button>
          </div>
        </Modal>
      )}

      {(modal === "rejectUnassignedWO" || modal === "deleteWO") && woData && (
        <Modal
          onRequestClose={shellDismissal.requestClose}
          dismissDisabled={modalLoading}
          title="Reject work order?"
          width={480}
          closeOnBackdrop={!modalLoading}
        >
          <div style={{ fontSize: 13, color: T.muted, lineHeight: 1.6 }}>
            Reject <span className="mono" style={{ color: T.ink, fontWeight: 700 }}>{woData.id}</span>{" "}
            <CopyWorkOrderButton value={woData.id} /> before assignment? It will leave every active portal queue and no contractor will be notified.
            <br /><br />
            Only untouched, unassigned work can be removed. History is retained with a staff-only audit record. A later intake email for the same work-order number remains archived; any historical correction requires a separately approved recovery process.
          </div>
          <div style={{ marginTop: 18 }}>
            <Field label="Reason (required)" required>
              <TA
                rows={3}
                maxLength={500}
                value={rejectWorkOrderReason}
                onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setRejectWorkOrderReason(event.target.value)}
                placeholder="Why is this call being rejected?"
                autoFocus
              />
            </Field>
            <div style={{ marginTop: 5, textAlign: "right", fontSize: 10, color: T.subtle }}>
              {rejectWorkOrderReason.trim().length}/500
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 20, justifyContent: "flex-end" }}>
            <button
              type="button"
              onClick={() => shellDismissal.requestClose("cancel_button")}
              disabled={modalLoading}
              className="btn-soft"
            >Cancel</button>
            <button
              type="button"
              onClick={async () => {
                setModalLoading(true);
                try {
                  const rejected = await doRejectUnassignedWO(
                    woData.id,
                    rejectWorkOrderReason,
                  );
                  if (rejected) {
                    setRejectWorkOrderReason("");
                    setModal(null);
                  }
                } finally {
                  setModalLoading(false);
                }
              }}
              disabled={modalLoading
                || rejectWorkOrderReason.trim().length < 5
                || rejectWorkOrderReason.trim().length > 500}
              style={{
                padding: "10px 18px",
                borderRadius: 10,
                background: T.danger,
                color: "#fff",
                border: "none",
                cursor: modalLoading ? "default" : "pointer",
                fontWeight: 600,
                fontSize: 12,
                fontFamily: "inherit",
                opacity: modalLoading
                  || rejectWorkOrderReason.trim().length < 5
                  || rejectWorkOrderReason.trim().length > 500
                  ? 0.6
                  : 1,
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >{modalLoading ? <><BtnSpinner />Rejecting...</> : "Reject work order"}</button>
          </div>
        </Modal>
      )}

      {modal === "duplicateForReassignment" && woData && (
        <Modal
          onRequestClose={shellDismissal.requestClose} dismissDisabled={modalLoading}
          title="Duplicate for reassignment?"
          width={500}
          closeOnBackdrop={!modalLoading}
        >
          <div style={{ fontSize: 13, color: T.muted, lineHeight: 1.6 }}>
            Create a new unassigned copy of <span className="mono" style={{ color: T.ink, fontWeight: 700 }}>{woData.id}</span>{" "}
            <CopyWorkOrderButton value={woData.id} /> for a different contractor?
            <br /><br />
            The new portal record will use the next available suffix from the canonical 7-Eleven number, such as <span className="mono" style={{ color: T.ink }}>{woData.duplicateRootWorkOrderId || woData.id}-1</span>, while 7-Eleven updates and outbound billing continue using <span className="mono" style={{ color: T.ink }}>{woData.duplicateRootWorkOrderId || woData.id}</span>. It copies the 7-Eleven intake, store, priority, SLA, AFM, and NTE information.
            <br /><br />
            The original work order remains unchanged so its current contractor can finish invoicing. Technician details, invoices, notes, activities, visits, photos, reports, estimates, parts, and other prior workflow records are not copied.
            <br /><br />
            The current contractor will be emailed automatically to stop field work and use the original record only for approved incurred-cost invoicing.
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 22, justifyContent: "flex-end" }}>
            <button type="button" onClick={() => shellDismissal.requestClose("cancel_button")} disabled={modalLoading} className="btn-soft">Cancel</button>
            <button
              type="button"
              onClick={async () => {
                setModalLoading(true);
                try {
                  const duplicate = await doDuplicateForReassignment(woData.id);
                  if (duplicate) setModal(null);
                } finally {
                  setModalLoading(false);
                }
              }}
              disabled={modalLoading}
              className="btn-primary"
              style={modalActionStyle}
            >{modalLoading ? <><BtnSpinner />Duplicating...</> : "Create unassigned duplicate"}</button>
          </div>
        </Modal>
      )}

      {modal === "closeWithoutInvoice" && woData && (
        <Modal onRequestClose={shellDismissal.requestClose} dismissDisabled={modalLoading} title="Close without an invoice" width={460}>
          <div style={{ fontSize: 13, color: T.muted, marginBottom: 20, lineHeight: 1.55 }}>
            Close <span className="mono" style={{ color: T.accent, fontWeight: 600 }}>{woData.id}</span>{" "}
            <CopyWorkOrderButton value={woData.id} /> without an invoice? The work order will appear in History immediately and leave the active board after the normal 24-hour closed-job window.
            <br /><br />No invoice, line item, activity, photo, part, or assignment history will be deleted. Any open visit will be closed at the time of this action.
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button onClick={() => shellDismissal.requestClose("cancel_button")} disabled={modalLoading} className="btn-soft">Cancel</button>
            <button
              onClick={async () => {
                setModalLoading(true);
                try {
                  const expectedUpdatedAt = await awaitCurrentWorkOrderVersion(woData.id, woData.updatedAt);
                  if (!expectedUpdatedAt) {
                    fire("Work-order version is missing. Refresh the page before closing this work order.");
                    return;
                  }
                  const closed = await doCloseWithoutInvoice(
                    woData.id,
                    Number(woData.workflowCycle || 0),
                    Number(woData.contractorAssignmentVersion || 0),
                    expectedUpdatedAt,
                  );
                  if (closed) setModal(null);
                } finally {
                  setModalLoading(false);
                }
              }}
              disabled={modalLoading}
              className="btn-primary"
              style={modalActionStyle}
            >{modalLoading ? <><BtnSpinner />Closing...</> : "Close — no invoice"}</button>
          </div>
        </Modal>
      )}

      {modal === "closeReopenedFollowUp" && woData && followUpCloseSnapshot && (
        <CloseReopenedFollowUpModal
          key={`${currentUser.id}:${followUpCloseSnapshot.id}`}
          workOrderId={followUpCloseSnapshot.id}
          onClose={() => setModal(null)}
          onConfirm={async reason => {
            const expectedUpdatedAt = await awaitCurrentWorkOrderVersion(
              followUpCloseSnapshot.id,
              followUpCloseSnapshot.updatedAt,
            );
            if (!expectedUpdatedAt) {
              fire("Work-order version is missing. Refresh the page before closing this follow-up.");
              return false;
            }
            return doCloseReopenedFollowUp(
              followUpCloseSnapshot.id,
              followUpCloseSnapshot.workflowCycle,
              followUpCloseSnapshot.contractorAssignmentVersion,
              expectedUpdatedAt,
              reason,
            );
          }}
        />
      )}

      {modal === "reopen" && reopenTarget && (() => {
        const reopenOptions = workOrderReopenOptions(reopenTarget);
        return (
          <Modal
            onRequestClose={shellDismissal.requestClose} dismissDisabled={modalLoading}
            closeOnBackdrop={!modalLoading}
            title="Reopen work order"
            width={540}
          >
            <div style={{ fontSize: 13, color: T.muted, marginBottom: 18, lineHeight: 1.55 }}>
              Choose why <span className="mono" style={{ color: T.accent, fontWeight: 600 }}>{reopenTarget.id}</span>{" "}
              <CopyWorkOrderButton value={reopenTarget.id} /> is being reopened. The selected purpose determines which operational queue receives it.
            </div>

            <div role="radiogroup" aria-label="Reopen purpose" style={{ display: "grid", gap: 10, marginBottom: 16 }}>
              {reopenOptions.map(option => {
                const selected = reopenMode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={option.disabled || modalLoading}
                    onClick={() => {
                      setReopenMode(option.value);
                      setReopenError("");
                    }}
                    style={{
                      padding: "13px 14px",
                      borderRadius: 12,
                      border: `1px solid ${selected ? T.accent : T.border}`,
                      background: selected ? T.accentSoft : T.surface,
                      color: T.ink,
                      textAlign: "left",
                      fontFamily: "inherit",
                      cursor: option.disabled || modalLoading ? "not-allowed" : "pointer",
                      opacity: option.disabled ? 0.55 : 1,
                    }}
                  >
                    <span style={{ display: "block", fontSize: 13, fontWeight: 800 }}>{option.label}</span>
                    <span style={{ display: "block", marginTop: 4, fontSize: 11, color: T.muted, lineHeight: 1.45 }}>
                      {option.disabledReason || option.description}
                    </span>
                  </button>
                );
              })}
            </div>

            <Field label="Reason for reopening *" required error={reopenError}>
              <TA
                rows={3}
                maxLength={WORK_ORDER_REOPEN_REASON_MAX_LENGTH}
                value={reopenReason}
                onChange={(event: ChangeEvent<HTMLTextAreaElement>) => {
                  setReopenReason(event.target.value);
                  setReopenError("");
                }}
                disabled={modalLoading}
                placeholder="Explain what needs to continue or be corrected..."
                aria-invalid={Boolean(reopenError)}
              />
            </Field>
            <div style={{ marginTop: -8, marginBottom: 14, textAlign: "right", fontSize: 10, color: T.subtle }}>
              {reopenReason.length}/{WORK_ORDER_REOPEN_REASON_MAX_LENGTH}
            </div>

            <div role="note" style={{ padding: "11px 12px", borderRadius: 10, background: T.warnSoft, color: "#73560C", fontSize: 11, lineHeight: 1.5, marginBottom: 14 }}>
              Existing invoices, contractor and technician assignments, historical activities, and prior visits will not be changed. Reopening sends no dispatch notification.
            </div>

            {reopenError && (
              <div role="alert" style={{ color: T.danger, background: T.dangerSoft, borderRadius: 9, padding: "9px 11px", fontSize: 11, marginBottom: 14 }}>
                {reopenError}
              </div>
            )}

            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => shellDismissal.requestClose("cancel_button")}
                disabled={modalLoading}
                className="btn-soft"
              >Cancel</button>
              <button
                type="button"
                onClick={async () => {
                  if (!reopenMode) {
                    setReopenError("Choose whether this is for field work or billing follow-up.");
                    return;
                  }
                  const reasonError = validateWorkOrderReopenReason(reopenReason);
                  if (reasonError) {
                    setReopenError(reasonError);
                    return;
                  }

                  setModalLoading(true);
                  setReopenError("");
                  try {
                    const reopened = await doReopen(
                      reopenTarget.id,
                      reopenMode,
                      normalizeWorkOrderReopenReason(reopenReason),
                    );
                    if (reopened) {
                      closeReopenModal();
                    } else {
                      setReopenError("The work order was not reopened. Review the error message, then retry.");
                    }
                  } finally {
                    setModalLoading(false);
                  }
                }}
                disabled={modalLoading}
                className="btn-primary"
                style={modalActionStyle}
              >{modalLoading ? <><BtnSpinner />Reopening...</> : "Reopen work order"}</button>
            </div>
          </Modal>
        );
      })()}

      {modal === "deleteActivity" && pendingDelete && (
        <Modal onRequestClose={shellDismissal.requestClose} dismissDisabled={modalLoading} title="Delete comment" width={420}>
          <div style={{ fontSize: 13, color: T.muted, marginBottom: 20, lineHeight: 1.55 }}>
            Delete this comment? This cannot be undone.
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button onClick={() => shellDismissal.requestClose("cancel_button")} disabled={modalLoading} className="btn-soft">Cancel</button>
            <button
              onClick={async () => {
                setModalLoading(true);
                try {
                  if (pendingDelete) await doDeleteActivity(pendingDelete.woId, pendingDelete.activityId);
                  setModal(null);
                  setPendingDelete(null);
                } finally {
                  setModalLoading(false);
                }
              }}
              disabled={modalLoading}
              style={{ padding: "10px 18px", borderRadius: 10, background: T.danger, color: "#fff", border: "none", cursor: modalLoading ? "default" : "pointer", fontWeight: 600, fontSize: 12, fontFamily: "inherit", opacity: modalLoading ? 0.7 : 1, display: "flex", alignItems: "center", gap: 6 }}
            >{modalLoading ? <><BtnSpinner />Deleting...</> : "Delete"}</button>
          </div>
        </Modal>
      )}

      {modal === "editWO" && woData && isManager && (() => {
        const saveEdit = async () => {
          const orig: any = {
            priority: woData.priority || "",
            store: woData.store || "", city: woData.city || "", addr: woData.addr || "",
            lineOfService: woData.lineOfService || "", businessService: woData.businessService || "",
            category: woData.category || "", subCategory: woData.subCategory || "",
            afm: woData.afm || "", afmEmail: woData.afmEmail || "",
            summary: woData.summary || "", description: woData.description || "",
          };
          const patch: any = {};
          const entries: string[] = [];
          const textFields: [string, string][] = [
            ["store", "Store number"], ["city", "City"], ["addr", "Address"],
            ["lineOfService", "Line of Service"], ["businessService", "Business Service"],
            ["category", "Category"], ["subCategory", "Sub Category"],
            ["afm", "AFM name"], ["afmEmail", "AFM email"],
            ["summary", "Short description"], ["description", "Description"],
          ];
          for (const [key, label] of textFields) {
            const next = (editWoForm[key] || "").trim();
            if (next !== orig[key]) {
              patch[key] = next;
              entries.push(`${label} changed${orig[key] ? ` from "${orig[key]}"` : ""} to "${next || "(blank)"}" by ${currentUser.name}.`);
            }
          }
          if (editWoForm.priority && editWoForm.priority !== orig.priority) {
            patch.priority = editWoForm.priority;
            const fromL = PRIORITY[orig.priority]?.label || orig.priority || "(none)";
            const toL = PRIORITY[editWoForm.priority]?.label || editWoForm.priority;
            entries.push(`Priority changed from ${fromL} to ${toL} by ${currentUser.name}.`);
            // Preserve every stored deadline, including a partially populated
            // row. This header edit is not an authoritative SLA escalation.
            Object.assign(patch, priorityEditSlaPatch(woData, editWoForm.priority));
          }
          if (entries.length === 0) { fire("No changes to save"); setModal(null); return; }
          setModalLoading(true);
          try {
            const ok = await doEditWorkOrder(woData.id, patch, entries);
            if (ok) setModal(null);
          } finally {
            setModalLoading(false);
          }
        };
        const set = (k: string) => (e: any) => setEditWoForm((f: any) => ({ ...f, [k]: e.target.value }));
        return (
          <Modal onRequestClose={shellDismissal.requestClose} dismissDisabled={modalLoading} title="Edit work order" width={620}>
            <div style={{ fontSize: 13, color: T.muted, marginBottom: 16, lineHeight: 1.55 }}>
              Editing <span className="mono" style={{ color: T.accent, fontWeight: 600 }}>{woData.id}</span>{" "}
              <CopyWorkOrderButton value={woData.id} />. Status, contractor assignment, and timestamps have their own actions and aren't edited here. Each change is logged.
            </div>
            <div style={{ display: "grid", gap: 14 }}>
              <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Priority"><Sel value={editWoForm.priority} onChange={set("priority")}>
                  {Object.entries(PRIORITY).map(([k, v]: any) => <option key={k} value={k}>{v.label}</option>)}
                </Sel></Field>
              </div>
              <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Store Number"><Input value={editWoForm.store} onChange={set("store")} /></Field>
                <Field label="City, State"><Input value={editWoForm.city} onChange={set("city")} /></Field>
              </div>
              <Field label="Store Address"><Input value={editWoForm.addr} onChange={set("addr")} /></Field>
              <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Line of Service"><Input value={editWoForm.lineOfService} onChange={set("lineOfService")} /></Field>
                <Field label="Business Service"><Sel value={editWoForm.businessService} onChange={set("businessService")}>
                  <option value="">Not set</option>
                  {["Refrigeration equipment", "Frozen Beverage - Equipment", "Cold Beverage - Equipment", "HVAC", "EMS", "Plumbing", "Hot food", "Ice merchandiser", "Walk-in cooler/freezer", "Septic/Grease"].map(c => <option key={c}>{c}</option>)}
                </Sel></Field>
              </div>
              <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Category"><Input value={editWoForm.category} onChange={set("category")} /></Field>
                <Field label="Sub Category"><Input value={editWoForm.subCategory} onChange={set("subCategory")} /></Field>
              </div>
              <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="AFM Name"><Input value={editWoForm.afm} onChange={set("afm")} /></Field>
                <Field label="AFM Email"><Input value={editWoForm.afmEmail} onChange={set("afmEmail")} /></Field>
              </div>
              <Field label="Short Description"><Input value={editWoForm.summary} onChange={set("summary")} /></Field>
              <Field label="Description"><TA rows={3} value={editWoForm.description} onChange={set("description")} /></Field>
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 22, justifyContent: "flex-end" }}>
              <button onClick={() => shellDismissal.requestClose("cancel_button")} className="btn-soft">Cancel</button>
              <button onClick={saveEdit} disabled={modalLoading} className="btn-primary" style={{ opacity: modalLoading ? 0.7 : 1, cursor: modalLoading ? "default" : "pointer" }}>{modalLoading ? "Saving..." : "Save changes"}</button>
            </div>
          </Modal>
        );
      })()}

      {modal === "startWork" && woData && (
        <Modal onRequestClose={shellDismissal.requestClose} dismissDisabled={modalLoading} title={woData.functionalStatus === "Awaiting Parts" ? "Resume work" : "Start work"} width={440}>
          <div style={{ fontSize: 13, color: T.muted, marginBottom: 16 }}>Checking in at Store #{woData.store}. Status will auto-sync to 7-Eleven.</div>
          <div style={{ display: "grid", gap: 14 }}>
            {woData.assignmentTransferPendingVisit ? (
              <div role="note" style={{ fontSize: 12, color: T.muted }}>Start a new visit now for the receiving assignment. The previous administratively closed visit is not inherited. Any later actual-time correction requires a reason and audit evidence.</div>
            ) : <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <Field label="Arrival date"><DatePickerField value={startDateInput} onChange={(value: string) => { setStartDateInput(value); setStartWorkError(""); }} /></Field>
              <Field label="Arrival time"><TimePickerField value={startTimeInput} onChange={(value: string) => { setStartTimeInput(value); setStartWorkError(""); }} /></Field>
            </div>}
            <Field label="Initial notes"><TA rows={2} value={startNotesInput} onChange={(e: any) => { setStartNotesInput(e.target.value); setStartWorkError(""); }} placeholder="What are you seeing on site?" /></Field>
          </div>
          {startWorkError && (
            <div role="alert" aria-live="assertive" style={{ color: T.danger, background: T.dangerSoft, borderRadius: 9, padding: "10px 12px", fontSize: 12, lineHeight: 1.5, marginTop: 16 }}>
              {startWorkError}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, marginTop: 22, justifyContent: "flex-end" }}>
            <button type="button" onClick={() => shellDismissal.requestClose("cancel_button")} className="btn-soft">Cancel</button>
            <button
              type="button"
              onClick={async () => {
                setStartWorkError("");
                setModalLoading(true);
                try {
                  const started = await doStartWork(woData.id, startNotesInput, setStartWorkError);
                  if (started) setModal(null);
                  else setStartWorkError((current) => current || "Start work could not be confirmed. Refresh the work order and try again.");
                } catch {
                  setStartWorkError("Start work could not be confirmed. Refresh the work order and try again.");
                } finally {
                  setModalLoading(false);
                }
              }}
              disabled={modalLoading}
              className="btn-accent"
              style={modalActionStyle}
            >{modalLoading ? <><BtnSpinner />{woData.functionalStatus === "Awaiting Parts" ? "Resuming..." : "Starting..."}</> : woData.assignmentTransferPendingVisit ? "Start new visit now" : (woData.functionalStatus === "Awaiting Parts" ? "Resume" : "Start work")}</button>
          </div>
        </Modal>
      )}

      {modal === "pauseWork" && woData && (
        <Modal onRequestClose={shellDismissal.requestClose} dismissDisabled={modalLoading} title={capitalReviewCheckout ? "Clock out for capital review" : "Pause work"} width={500}>
          <div style={{ fontSize: 13, color: T.muted, marginBottom: 16 }}>
            {capitalReviewCheckout
              ? "Record the real checkout for this visit. The capital quote and authorization stage will remain unchanged."
              : "Why can't the job be completed this trip?"}
          </div>
          <div style={{ display: "grid", gap: 14 }}>
            {capitalReviewCheckout ? (
              <div role="note" style={{ padding: "11px 12px", borderRadius: 9, background: T.warnSoft, color: "#73560C", fontSize: 12, lineHeight: 1.5 }}>
                Reason: Capital review. P1 must authorize the next field visit before Resume becomes available.
              </div>
            ) : (
              <Field label="Reason"><Sel value={pauseReasonInput} onChange={(e: any) => { setPauseReasonInput(e.target.value); setPauseWorkError(""); }}>
                <option value="">Select...</option>
                <option value="Temporary fix">Temporary fix - equipment partially working</option>
                <option value="Awaiting parts">Awaiting parts - equipment completely down</option>
              </Sel></Field>
            )}
            <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <Field label="Stamp-out date"><DatePickerField value={pauseDateInput} onChange={(value: string) => { setPauseDateInput(value); setPauseWorkError(""); }} /></Field>
              <Field label="Stamp-out time"><TimePickerField value={pauseTimeInput} onChange={(value: string) => { setPauseTimeInput(value); setPauseWorkError(""); }} /></Field>
            </div>
            {!capitalReviewCheckout && pauseReasonInput === "Awaiting parts" && (
              <div style={{ padding: "14px 16px", background: T.warnSoft, borderRadius: 10, border: `1px solid ${T.warn}33` }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: T.warn, textTransform: "uppercase", letterSpacing: 0.8 }}>Parts on order</div>
                  <button
                    type="button"
                    onClick={() => { setPausePartsList(prev => [...prev, { uiId: crypto.randomUUID(), description: "", partNumber: "", qty: 1, expectedReturnDate: "" }]); setPauseWorkError(""); }}
                    className="btn-soft"
                    style={{ padding: "5px 10px", fontSize: 11 }}
                  >+ Add part</button>
                </div>
                {pausePartsList.length === 0 && (
                  <div style={{ fontSize: 12, color: T.muted, marginBottom: 10, lineHeight: 1.5 }}>
                    Add one row per part you're waiting on. Status starts as <strong>Ordered</strong> — update Shipped / Received / Backordered from the parts list on the work order.
                  </div>
                )}
                <div style={{ display: "grid", gap: 12 }}>
                  {pausePartsList.map((row, i) => (
                    <div key={row.uiId} style={{ background: T.surface, borderRadius: 8, padding: 10, border: `1px solid ${T.warn}22` }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                        <div style={{ fontSize: 10, fontWeight: 700, color: T.subtle, textTransform: "uppercase", letterSpacing: 0.6 }}>Part {i + 1}</div>
                        <button
                          type="button"
                          aria-label={`Remove part ${i + 1}`}
                          onClick={() => { setPausePartsList(prev => prev.filter((_, j) => j !== i)); setPauseWorkError(""); }}
                          style={{ background: "transparent", border: "none", color: T.subtle, cursor: "pointer", fontSize: 14, padding: 0 }}
                        >x</button>
                      </div>
                      <div style={{ display: "grid", gap: 8 }}>
                        <Field label="Description"><Input value={row.description} onChange={(e: any) => { setPausePartsList(prev => prev.map((r, j) => j === i ? { ...r, description: e.target.value } : r)); setPauseWorkError(""); }} placeholder="e.g. Evaporator coil" /></Field>
                        <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1.4fr 70px", gap: 8 }}>
                          <Field label="Part number"><Input value={row.partNumber} onChange={(e: any) => setPausePartsList(prev => prev.map((r, j) => j === i ? { ...r, partNumber: e.target.value } : r))} placeholder="e.g. BHL136BE" /></Field>
                          <Field label="Qty"><Input type="number" min="1" step="1" value={row.qty} onChange={(e: any) => setPausePartsList(prev => prev.map((r, j) => j === i ? { ...r, qty: Number(e.target.value) || 1 } : r))} /></Field>
                        </div>
                        <Field label="Expected return date"><DatePickerField value={row.expectedReturnDate} onChange={(v: string) => setPausePartsList(prev => prev.map((r, j) => j === i ? { ...r, expectedReturnDate: v } : r))} placeholder="Select return date" placement="right" mobileYOffset={-44} desktopYOffset={-72} avoidDesktopBottomCut /></Field>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <Field label="Notes"><TA rows={2} value={pauseNotesInput} onChange={(e: any) => { setPauseNotesInput(e.target.value); setPauseWorkError(""); }} placeholder="Explain what was done so far..." /></Field>
          </div>
          {pauseWorkError && (
            <div role="alert" aria-live="assertive" style={{ color: T.danger, background: T.dangerSoft, borderRadius: 9, padding: "10px 12px", fontSize: 12, lineHeight: 1.5, marginTop: 16 }}>
              {pauseWorkError}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, marginTop: 22, justifyContent: "flex-end" }}>
            <button type="button" onClick={() => shellDismissal.requestClose("cancel_button")} className="btn-soft">Cancel</button>
            <button
              type="button"
              onClick={async () => {
                setPauseWorkError("");
                const effectiveReason = capitalReviewCheckout ? "Capital review" : pauseReasonInput;
                const validationError = validatePauseWorkForm(effectiveReason, pausePartsList);
                if (validationError) {
                  setPauseWorkError(validationError);
                  return;
                }
                setModalLoading(true);
                try {
                  const paused = await doPauseWork(woData.id, effectiveReason, partDescInput, partNumInput, partEtaInput, pauseNotesInput,
                    capitalReviewCheckout ? [] : pausePartsList.map(({ description, partNumber, qty, expectedReturnDate }) => ({ description, partNumber, qty, expectedReturnDate })),
                    setPauseWorkError);
                  if (paused) setModal(null);
                  else setPauseWorkError((current) => current || "Pause could not be confirmed. Refresh the work order and try again.");
                } catch {
                  setPauseWorkError("Pause could not be confirmed. Refresh the work order and try again.");
                } finally {
                  setModalLoading(false);
                }
              }}
              disabled={modalLoading}
              className="btn-accent"
              style={modalActionStyle}
            >{modalLoading
              ? <><BtnSpinner />{capitalReviewCheckout ? "Clocking out..." : "Pausing..."}</>
              : capitalReviewCheckout ? "Clock out visit" : "Pause work"}</button>
          </div>
        </Modal>
      )}

      {modal === "closeComplete" && woData && !isManager && (
        <Modal
          onRequestClose={shellDismissal.requestClose}
          dismissDisabled={modalLoading}
          title="Mark work complete"
          width={540}
        >
          <div style={{ fontSize: 13, color: T.muted, marginBottom: 16 }}>
            Complete the job for Store #{woData.store}. Asset info is required. Contractor invoicing remains a separate workflow.
          </div>
          <div style={{ display: "grid", gap: 14 }}>
            <div style={{ padding: "14px 16px", background: T.accentSoft, borderRadius: 10, border: `1px solid ${T.accentRing}` }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: T.accent, marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.8 }}>Asset information (required)</div>
              <Field label="Equipment make"><Input value={assetMakeInput} onChange={(e: any) => { setAssetMakeInput(e.target.value); setCloseCompleteError(""); }} placeholder="e.g. Taylor" /></Field>
              <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 12 }}>
                <Field label="Asset model"><Input value={assetModelInput} onChange={(e: any) => { setAssetModelInput(e.target.value); setCloseCompleteError(""); }} placeholder="e.g. Taylor 340" /></Field>
                <Field label="Serial number"><Input value={assetSerialInput} onChange={(e: any) => { setAssetSerialInput(e.target.value); setCloseCompleteError(""); }} placeholder="e.g. TY-2022-81402" /></Field>
              </div>
              <div style={{ marginTop: 12 }}>
                <Field label="Equipment year *"><Input type="number" value={assetYearInput} onChange={(e: any) => { setAssetYearInput(e.target.value); setCloseCompleteError(""); }} placeholder="e.g. 2019" /></Field>
              </div>
            </div>
            <div style={{ padding: "14px 16px", background: T.successSoft, borderRadius: 10, border: `1px solid ${T.success}33` }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: T.success, marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.8 }}>DSP closure</div>
              <Field label="Resolution code"><Sel value={resolutionInput} onChange={(e: any) => { setResolutionInput(e.target.value); setCloseCompleteError(""); }}>
                <option value="">Select...</option>
                <option>Nuisance</option>
                <option>Current Asset Repaired</option>
                <option>Current Asset Replaced</option>
                <option>OEM Warranty Related</option>
                <option>Other</option>
              </Sel></Field>
            </div>
            <Field label="Closing notes" controlId="resolution-notes"><TA id="resolution-notes" rows={3} value={resolutionNotesInput} onChange={(e: any) => { setResolutionNotesInput(e.target.value); setCloseCompleteError(""); }} placeholder="Brief summary of what was found and done..." /></Field>
            <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <Field label="End date"><DatePickerField value={closeDateInput} onChange={(value: string) => { setCloseDateInput(value); setCloseCompleteError(""); }} /></Field>
              <Field label="End time"><TimePickerField value={closeTimeInput} onChange={(value: string) => { setCloseTimeInput(value); setCloseCompleteError(""); }} /></Field>
            </div>
          </div>
          {closeCompleteError && (
            <div role="alert" aria-live="assertive" style={{ color: T.danger, background: T.dangerSoft, borderRadius: 9, padding: "10px 12px", fontSize: 12, lineHeight: 1.5, marginTop: 16 }}>
              {closeCompleteError}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, marginTop: 22, justifyContent: "flex-end" }}>
            <button onClick={() => shellDismissal.requestClose("cancel_button")} className="btn-soft">Cancel</button>
            <button
              onClick={async () => {
              setCloseCompleteError("");
              setModalLoading(true);
              try {
              const mk = assetMakeInput.trim();
              const m = assetModelInput.trim();
              const s = assetSerialInput.trim();
              const y = parseInt(assetYearInput, 10);
              if (!mk || !m || !s) { setCloseCompleteError("Equipment make, model, and serial number are required."); return; }
              const completedAt = closeDateInput && closeTimeInput
                ? storeLocalDateTimeToIso(
                    closeDateInput,
                    closeTimeInput,
                    timezoneForWorkOrder(woData),
                  )
                : new Date().toISOString();
              const completed = await doCloseComplete(
                woData.id,
                mk,
                m,
                s,
                resolutionInput,
                isFinite(y) ? y : null,
                completedAt,
                resolutionNotesInput,
                setCloseCompleteError,
              );
              if (completed !== false) setModal(null);
              } finally {
                setModalLoading(false);
              }
            }}
              disabled={modalLoading}
              className="btn-primary"
              style={modalActionStyle}
            >{modalLoading ? <><BtnSpinner />Completing...</> : "Mark work complete"}</button>
          </div>
        </Modal>
      )}

      <InvoiceCreateModal modal={modal} woData={invoiceFormWorkOrder} invSubtotal={invSubtotal} newInv={newInv} lineAmount={lineAmount} invoices={invoices} currentUser={currentUser} setNewInv={setNewInv} fmt={fmt} setModal={(v: any) => { if (v == null) setResumeDraft(null); setModal(v); }} resetNewInv={resetNewInv} doSubmitInvoice={doSubmitInvoice} doSaveDraftInvoice={doSaveDraft} doDownloadInvoice={doDownloadInvoice} pdfBusy={pdfBusy} resumeDraft={resumeDraft} nextInvNumFromDb={nextInvNumFromDb} woParts={woParts} />

      {isManager && !invoiceController && (
        <BillingInvoiceCreateModal
          modal={modal}
          currentUser={currentUser}
          workOrders={maskedWorkOrders}
          contractorInvoices={invoices}
          billingInvoices={billingInvoices}
          editingInvoice={billingDraftToEdit}
          initialSourceInvoiceId={billingSourceToStart}
          initialWorkOrderId={billingWorkOrderToStart}
          onProfitCalculatorHostChange={setBillingCalculatorHost}
          onProfitValuesChange={setBillingProfitValues}
          onClose={closeBillingInvoiceEditor}
          onCreated={(invoice: any) => {
            if (invoice?.id) {
              const detailKey = billingInvoiceByIdKey(
                invoice.id,
                directoryActorScope(currentUser),
              );
              // Stop an older detail request from replacing the authoritative
              // save response after navigation. A complete summary carries the
              // new invoice version used by the line-page query.
              void qc.cancelQueries(
                { queryKey: detailKey, exact: true },
                { revert: false },
              );
              if (invoice.projection === "summary") {
                qc.setQueryData(detailKey, invoice);
              } else {
                qc.removeQueries({ queryKey: detailKey, exact: true });
              }
            }
            qc.setQueryData(BILLING_INVOICES_KEY, (items: any[] | undefined) => {
              if (!invoice?.id) return items || [];
              const exists = (items || []).some(item => item.id === invoice.id);
              return exists
                ? (items || []).map(item => item.id === invoice.id ? invoice : item)
                : [invoice, ...(items || [])];
            });
            void refreshBillingMutation(invoice?.id, invoice?.wot, true);
            if (invoice?.id) {
              setSelectedWO(null);
              setSelectedBillingInvoice(invoice.id);
              setPage("billing");
            }
            setModal(null);
            setBillingDraftToEdit(null);
            setBillingSourceToStart(null);
            setBillingWorkOrderToStart(null);
          }}
          fire={fire}
          fmt={fmt}
        />
      )}

      {modal === "invoiceSubmitted" && submittedInvoiceNum && (() => {
        const inv = submittedInvoiceTarget;
        return (
          <Modal onClose={() => { setModal(null); setSubmittedInvoiceNum(null); }} title={`Invoice #${submittedInvoiceNum} submitted`} width={440}>
            {invoiceSubmissionWarning?.scope === JSON.stringify(directoryScopeKey(currentUser)) && (
              <div role="alert" data-invoice-submission-warning style={{ marginBottom: 16, padding: "12px 14px", borderRadius: 10,
                color: T.warn, background: T.warnSoft, fontSize: 12, lineHeight: 1.5 }}>
                {invoiceSubmissionWarning.message}
              </div>
            )}
            <div style={{ fontSize: 13, color: T.muted, marginBottom: 22, lineHeight: 1.55 }}>
              Submitted to AFM for approval. You can find a copy in your Invoices tab anytime.
              {!isManager && currentUser?.canInvoice === true && (
                <div style={{ marginTop: 8 }}>
                  Field completion and invoicing closeout are separate. Return to the work order to mark field work complete when finished; after every invoice is submitted, choose Done invoicing — close contractor job.
                </div>
              )}
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button onClick={() => { fire(`Invoice #${submittedInvoiceNum} saved`); setModal(null); setSubmittedInvoiceNum(null); }} className="btn-soft">Done</button>
              <button
                onClick={async () => { if (inv) await doDownloadInvoice(inv); }}
                disabled={pdfBusy || !inv}
                className="btn-primary"
                style={{ display: "flex", alignItems: "center", gap: 6, opacity: (pdfBusy || !inv) ? 0.6 : 1, cursor: (pdfBusy || !inv) ? "default" : "pointer" }}
              >
                <Ico d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" size={13} color="currentColor" />
                {pdfBusy ? "Preparing..." : "Download PDF"}
              </button>
            </div>
          </Modal>
        );
      })()}

      {isManager && !invoiceController && (
        <AddressBookModal
          open={modal === "addressBook"}
          onClose={() => setModal(null)}
        />
      )}

      <BillingProfitCalculator
        key={JSON.stringify([currentUser?.id, modal === "createBillingInvoice" ? billingProfitValues : selectedBillingInvoiceData?.id])}
        visible={isManager && !invoiceController && (page === "billing" || modal === "createBillingInvoice")}
        host={modal === "createBillingInvoice" ? billingCalculatorHost : billingPageCalculatorHost}
        fmt={fmt}
        initialCost={modal === "createBillingInvoice" ? billingProfitValues?.cost : selectedBillingInvoiceData?.contractorCost ?? null}
        initialSell={modal === "createBillingInvoice" ? billingProfitValues?.sell : selectedBillingInvoiceData?.subtotal ?? null}
      />

      {lightbox && <Modal title="Work-order photo" width={1000} onRequestClose={() => setLightbox(null)}>
        <img src={lightbox} alt="Work-order photo" style={{ maxWidth: "100%", maxHeight: "75vh", objectFit: "contain", borderRadius: 10 }} />
      </Modal>}

      {shellDismissal.dialog}
      {logoutConfirmation && <Modal title="Sign out and remove local drafts?" width={460}
        onRequestClose={() => { if (!logoutLoading) setLogoutConfirmation(false); }}
        dismissDisabled={logoutLoading} closeOnBackdrop={false}
        description="Signing out removes this account’s local drafts and unsaved changes from this browser. Submitted records are not affected.">
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" className="btn-soft" data-modal-initial-focus="true" disabled={logoutLoading}
            onClick={() => setLogoutConfirmation(false)}>Keep working</button>
          <button type="button" className="btn-primary" data-destructive="true" disabled={logoutLoading}
            onClick={() => { void performLogout(); }}>{logoutLoading ? "Signing out..." : "Sign out and remove drafts"}</button>
        </div>
      </Modal>}

      {toast && <div className="app-toast">{toast}</div>}
    </div>
    </DirectoryScopeProvider>
  );
}

export default function PortalShell() {
  const [authPage, setAuthPage] = useState("dashboard");
  const [, setAuthSelectedWorkOrder] = useState<string | null>(null);
  const [, setAuthAiNote] = useState<null>(null);
  const [, setAuthInvoices] = useState<never[]>([]);
  const [authToast, setAuthToast] = useState<string | null>(null);
  const [imageErrors, setImageErrors] = useState<Record<string, boolean>>({});
  const fire = useCallback((message: string) => {
    setAuthToast(message);
    window.setTimeout(() => setAuthToast(null), 2800);
  }, []);
  const auth = useAuth({ fire, setPage: setAuthPage, setSelectedWO: setAuthSelectedWorkOrder,
    setAiNote: setAuthAiNote, setInvoices: setAuthInvoices });
  const currentUser = auth.hasSession ? auth.currentUser : null;

  if (!currentUser || currentUser.active !== true) return <LoginForm
    loginEmail={auth.loginEmail} setLoginEmail={auth.setLoginEmail}
    loginPassword={auth.loginPassword} setLoginPassword={auth.setLoginPassword}
    rememberMe={auth.rememberMe} setRememberMe={auth.setRememberMe}
    loginLoading={auth.loginLoading} logoutLoading={false}
    loginError={currentUser?.active === false ? "Your account is inactive. Contact an administrator." : auth.loginError}
    fadeIn={auth.fadeIn} imageErrors={imageErrors} setImageErrors={setImageErrors} doLogin={auth.doLogin} CSS={CSS}
  />;

  return <>
    <PortalApplication key={JSON.stringify(directoryScopeKey(currentUser))} currentUser={currentUser} initialPage={authPage}
      refreshCurrentProfile={auth.refreshCurrentProfile} authLogout={auth.logout} />
    {authToast && <div role="status" className="app-toast">{authToast}</div>}
  </>;
}
