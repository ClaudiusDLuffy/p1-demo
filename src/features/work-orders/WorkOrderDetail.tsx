"use client";
// @ts-nocheck

import { useEffect, useId, useMemo, useState } from "react";
import { useUnsavedChangesGuard } from "../../lib/forms/useUnsavedChangesGuard";
import { safeErrorMessage } from "../../lib/errors/normalizeUnknown";
import { DirectorySelect } from "../directory/DirectorySelect";
import { DirectoryProfileName } from "../directory/DirectoryProfileName";
import { useDirectoryLabels, useDirectorySelection } from "../directory/queries";
import WorkOrderTechnicianPicker from "./WorkOrderTechnicianPicker";
import dynamic from "next/dynamic";
import { Modal } from "../../components/ui/Modal";
import { Input } from "../../components/ui/Input";
import { Sel } from "../../components/ui/Sel";
import { TA } from "../../components/ui/TA";
import { Badge } from "../../components/ui/Badge";
import { Avatar } from "../../components/ui/Avatar";
import { Field } from "../../components/ui/Field";
import { Ico } from "../../components/ui/Ico";
import { BtnSpinner, BtnSpinnerDark } from "../../components/ui/BtnSpinner";
import { CopyWorkOrderButton } from "../../components/ui/CopyWorkOrderButton";
import { CapitalWorkOrderBadge } from "../../components/ui/CapitalWorkOrderBadge";
import { SlaBadge } from "../../components/SlaBadge";
import { T, PRIORITY, STATUS, FUNCTIONAL_STATUS, MONTHS, P1_BUSINESS, SEVEN_BILL_TO } from "../../lib/constants";
import {
  canDeleteOwnContractorInvoice,
  canEditRejectedContractorInvoice,
} from "../../lib/invoicePermissions";
import { isInvoiceController } from "../../lib/staffPermissions";
import { computeSlaState, formatHourMinuteDuration } from "../../lib/slaConfig";
import { timezoneForWorkOrder } from "../../lib/billingRules";
import { getContractorCompletionControl } from "../../lib/contractorCompletion";
import { canonicalSevenElevenWorkOrderId } from "../../lib/workOrderIdentity";
import { canCloseReopenedFollowUpWithoutBilling } from "../../lib/reopenedFollowUpClose";
import {
  canReturnCompletedWorkOrderToField,
  COMPLETED_RETURN_REASON_MAX_LENGTH,
  validateCompletedReturnReason,
} from "../../lib/completedWorkOrderReturn";
import {
  canAssignWorkOrder,
  canChangeWorkOrderAssignment,
  canDuplicateWorkOrderForReassignment,
  canRejectUnassignedWorkOrder,
  canSetWorkOrderEta,
  workOrderVisitAction,
} from "../../lib/workOrderDispatchActions";
import {
  canFlagWorkOrderCapital,
  getSlaAgingStyle,
  getWorkOrderDateMeta,
  getWorkOrderProgressSteps,
  isInternalWorkOrderActivity,
  resolveWorkOrderClosedBy,
} from "../../lib/workOrderView";
import PhotoGallery from "../photos/PhotoGallery";
import { VaCoordinatorReadFeedback, canDisplayVaReadContent } from "../va-coordinator/VaCoordinatorReadFeedback";
import ReceivingDispatchStatus from "../receiving-dispatch/ReceivingDispatchStatus";
import { useBillingInvoicePageQuery } from "../billing/queries";
import { useInvoicesPageQuery } from "../invoices/queries";
import {
  useP1PartCostsQuery,
  useWorkOrderPartsQuery,
  useWorkOrdersPageQuery,
} from "./queries";
import {
  buildStoreWorkOrderHistory,
  storeWorkOrderHistoryTotal,
} from "../../lib/storeWorkOrderHistory";
import StoreWorkOrderHistory from "./StoreWorkOrderHistory";
import VisitTimeline from "./VisitTimeline";
import WorkOrderActivityPanels from "./WorkOrderActivityPanels";
import { useInvoicePartHints } from "./useInvoicePartHints";
import { DetailDisclosure } from "../../components/ui/DetailDisclosure";
import { WorkOrderCapitalActions } from "./WorkOrderCapitalActions";
import { CapitalSelfServiceModal } from "./CapitalSelfServiceModal";
import type { CapitalSelfServiceAction } from "./capitalSelfService";
import { belongsToCurrentBillingWork } from "./currentBillingDocument";
import { FocusedWorkOrderHeader } from "../simplified-work/FocusedWorkOrderHeader";
import { AttachmentsButton, WorkOrderAttachments, focusWorkOrderSection } from "./WorkOrderAttachments";
import { ExternalBillingPanel } from "../billing/ExternalBillingPanel";
import { LinkedBillingPanel } from "../billing/LinkedBillingPanel";
import { WorkOrderCloseOutPanel } from "./WorkOrderCloseOutPanel";
import { CapitalReviewPanel } from "../capital-review/CapitalReviewPanel";
import { isCapitalCloseOutWork, type CloseOutReviewSection } from "../../lib/workOrderCloseOut";

const WorkReportForm = dynamic(
  () => import("./WorkReportForm"),
  { ssr: false }
);
const QuoteCalculator = dynamic(
  () => import("./QuoteCalculatorWorkspace"),
  { ssr: false }
);
const ContractorEstimatePanel = dynamic(
  () => import("../estimates/ContractorEstimatePanel"),
  { ssr: false }
);
const PriorContractorInvoicePanel = dynamic(() => import("../invoices/PriorContractorInvoicePanel"), { ssr: false });

const PART_STATUS_ORDER: Record<string, number> = {
  backordered: 0,
  ordered: 1,
  shipped: 2,
  received: 3,
};
const EMPTY_INVOICES: never[] = [];

// ETA is stored as an ISO timestamp (timestamptz). Render it in the user's
// locale. Falls through to the raw string for any legacy non-ISO value so
// historic rows still display.
const formatEta = (v: any, workOrder?: any): string => {
  if (!v) return "";
  const s = String(v);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleString("en-US", {
    timeZone: timezoneForWorkOrder(workOrder),
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
};

export default function WorkOrderDetail(props: any) {
  const [layoutOverride, setLayoutOverride] = useState<{ id: string; focused: boolean } | null>(null);
  const [closeOutReview, setCloseOutReview] = useState<{ workOrderId: string; actorId: string; section: CloseOutReviewSection } | null>(null);
  const focused = layoutOverride?.id === props.selectedWO ? layoutOverride.focused : props.focused === true;
  const { photoUploadItems = [], retryPhotoUploads, cancelPhotoUploads, photoDeleteError = "", retryPhotoDeletion } = props;
  const { page, selectedWO, woData, workOrders: suppliedWorkOrders = [], invoices: suppliedInvoices = [], billingInvoices: suppliedBillingInvoices = [], modal, isManager, setSelectedWO, onBackFromWorkOrder, onViewStoreWorkOrders, setSelectedInvoice, onOpenContractorInvoice, setAiNote, setPage, slaLabel, slaRemaining, fmt, doAssign, doStraightToBilling, setReassignTarget, setModal, doCapitalFlag, doCapitalDecline, doCapitalResume, doCapitalComplete, onOpenBillingForWorkOrder, doMoveToInvoice, doFinishContractorInvoicing, doApproveInvoice, onApproveAndGoToBilling, doCloseWithoutInvoice, onRequestReopen, doReturnCompletedToField, doDownloadInvoice, doDeleteInvoice, doRejectInvoice, doRetractInvoiceRejection, openCreateInvoice, onConvertQuote, pdfBusy, activityMenuId, setActivityMenuId, setPendingDelete, currentUser, fire, aiNote, aiEnhancing, doAiEnhance, noteText, setNoteText, doPostNote, onPostVaSevenElevenUpdate, vaSevenElevenUpdatePosting = false, doSetTechnician, doAssignPortalTechnician, imageErrors, setImageErrors, setLightbox, doAddPhotos, doRemovePhoto, doDeleteActivity, doSetEta, doStartWork, doPauseWork, doCloseComplete, doMarkSevenElevenSynced, doMarkContractorAttention, doAcknowledgeContractorAttention, onMarkVaNoteCopiedToSevenEleven, vaAttachmentPaths = [], startDateInput, setStartDateInput, startTimeInput, setStartTimeInput, pauseDateInput, setPauseDateInput, pauseTimeInput, setPauseTimeInput, loadingStates = {}, woParts: suppliedWoParts = [], doAddPart, doUpdatePart, doDeletePart, doRequestP1PartOrder, doSetP1PartOrderStatus, staffTodo, staffTodoOwner, staffMyTodoCount = 0, staffTodoBusy = false, onAddStaffTodo, onCompleteStaffTodo, onTransferStaffTodo, onLoadMoreActivities, onLoadMorePhotos, onLoadMoreVisits, loadingMoreActivities = false, loadingMorePhotos = false, loadingMoreVisits = false } = props;
  const isVaCoordinator = currentUser?.role === "va_coordinator";
  const detailEnabled = Boolean(
    selectedWO
    && woData
    && ["work_orders", "wo_detail", "history"].includes(page),
  ) && !isVaCoordinator;
  const staffTodoCapacityUnknown = typeof props.staffMyTodoCount !== "number"
    || !Number.isSafeInteger(props.staffMyTodoCount) || props.staffMyTodoCount < 0;
  const { getUser } = useDirectoryLabels([woData?.contractor], detailEnabled);
  const contractorContact = useDirectorySelection("contact_detail", woData?.contractor, null, detailEnabled).data;
  const contractorCard = contractorContact || getUser(woData?.contractor);
  const contractorInvoiceQuery = useInvoicesPageQuery({
    state: "all",
    workOrderId: selectedWO,
    sort: "recent",
    limit: 100,
  }, detailEnabled, currentUser, { countEnabled: false });
  const billingInvoiceQuery = useBillingInvoicePageQuery({
    queue: "work_order",
    workOrderId: selectedWO,
    sort: "recent",
    direction: "desc",
    limit: 100,
  }, detailEnabled && isManager);
  const storeHistoryQuery = useWorkOrdersPageQuery({
    scope: "all",
    storeNumber: woData?.store || null,
    sort: "newest",
    limit: 25,
  }, detailEnabled && Boolean(woData?.store), currentUser, { countEnabled: isManager });
  const partsQuery = useWorkOrderPartsQuery(selectedWO, detailEnabled);
  const p1PartCostsQuery = useP1PartCostsQuery(
    selectedWO,
    detailEnabled && isManager,
  );
  const invoices = isVaCoordinator ? EMPTY_INVOICES : contractorInvoiceQuery.data?.items || suppliedInvoices;
  const billingInvoices = isVaCoordinator ? EMPTY_INVOICES : billingInvoiceQuery.data?.items || suppliedBillingInvoices;
  const workOrders = storeHistoryQuery.data?.items || suppliedWorkOrders;
  const woParts = useMemo(() => {
    const rows = partsQuery.data || suppliedWoParts;
    if (!isManager) return rows;
    const costs = new Map(
      (p1PartCostsQuery.data || []).map((cost: any) => [cost.partId, cost.unitCost]),
    );
    return rows.map((part: any) => ({
      ...part,
      p1UnitCost: costs.has(part.id) ? costs.get(part.id) : part.p1UnitCost ?? null,
    }));
  }, [isManager, p1PartCostsQuery.data, partsQuery.data, suppliedWoParts]);
  const openCreate = openCreateInvoice || (() => setModal("createInvoice"));
  // Multi-invoice approvals happen per row in the invoice group below.
  const [rejectingInv, setRejectingInv] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState("");
  const rejectFieldId = useId();
  const [deletingInvId, setDeletingInvId] = useState<string | null>(null);
  const [retractingInvId, setRetractingInvId] = useState<string | null>(null);
  const [busyInvId, setBusyInvId] = useState<string | null>(null);
  const [invoiceMenuId, setInvoiceMenuId] = useState<string | null>(null);
  const [returnToFieldOpen, setReturnToFieldOpen] = useState(false);
  const [returnToFieldReason, setReturnToFieldReason] = useState("");
  const [returnToFieldError, setReturnToFieldError] = useState("");
  useEffect(() => {
    setNoteText("");
  }, [selectedWO, setNoteText]);
  const copyWorkOrderNumber = async () => {
    const sevenElevenWorkOrderId = canonicalSevenElevenWorkOrderId(woData);
    try {
      await navigator.clipboard.writeText(sevenElevenWorkOrderId);
      fire(`7-Eleven work order ${sevenElevenWorkOrderId} copied`);
    } catch {
      fire("Could not copy the work order number");
    }
  };
  const viewInvoice = (inv: any) => {
    if (!inv?.id || !setSelectedInvoice) return;
    setInvoiceMenuId(null);
    if (onOpenContractorInvoice) {
      onOpenContractorInvoice(inv, woData?.id);
      return;
    }
    setSelectedInvoice(inv.id);
    setSelectedWO(null);
    setAiNote(null);
    setPage("invoices");
  };
  const approveInvoice = async (inv: any, goToBilling = false) => {
    setBusyInvId(inv.id);
    try {
      if (goToBilling && onApproveAndGoToBilling) {
        return await onApproveAndGoToBilling(inv);
      }
      return await doApproveInvoice(inv.id);
    } finally {
      setBusyInvId(null);
    }
  };
  const storeHistory = useMemo(
    () => woData ? workOrders.filter(w => w.store === woData.store && w.id !== woData.id) : [],
    [workOrders, woData]
  );
  const storeHistoryRows = useMemo(
    () => buildStoreWorkOrderHistory(woData, workOrders, 5),
    [workOrders, woData],
  );
  const storeHistoryTotal = storeWorkOrderHistoryTotal(
    storeHistoryRows,
    storeHistoryQuery.isPlaceholderData
      ? null
      : storeHistoryQuery.data?.totalCount,
  );
  const allVisibleActivities = useMemo(
    () => (woData?.activities || []).filter(
      (activity: any) => isManager || !isInternalWorkOrderActivity(activity),
    ),
    [isManager, woData?.activities],
  );
  const sameCategory = useMemo(
    () => woData ? storeHistory.filter(w => w.category === woData.category).length : 0,
    [storeHistory, woData]
  );
  const woInvoices = useMemo(
    () => woData ? invoices.filter(i => i.wot === woData.id && i.state !== "draft") : [],
    [invoices, woData]
  );
  // Parts tracking list for this WO (everyone — staff + contractor sees the
  // same list since the contractor view is for THEIR own job). Sort:
  // pending statuses first, received last, so what needs attention is at top.
  const myParts = useMemo(
    () => woData
      ? [...woParts]
          .filter(p => p.workOrderId === woData.id)
          .sort((a: any, b: any) => (PART_STATUS_ORDER[a.status] ?? 9) - (PART_STATUS_ORDER[b.status] ?? 9))
      : [],
    [woParts, woData]
  );
  // Preserve the informational loose-description match without loading every
  // invoice document into this ordinary work-order detail view.
  const invoicePartHints = useInvoicePartHints(selectedWO, myParts, detailEnabled);
  const billedPartIds = useMemo(() => new Set(invoicePartHints.data || []), [invoicePartHints.data]);
  const isPartBilled = (partId: string) => billedPartIds.has(partId);
  // All invoices on this WO (incl. drafts) for the per-WO group panel — drafts
  // get a "Resume" affordance, everything else gets state badges + actions.
  const woAllInvoices = useMemo(
    () => woData ? invoices.filter(i => i.wot === woData.id) : [],
    [invoices, woData]
  );
  const woBillingInvoices = useMemo(
    () => woData ? billingInvoices.filter(invoice => invoice.wot === woData.id) : [],
    [billingInvoices, woData],
  );
  const [capitalSelfService, setCapitalSelfService] = useState<{ id: string; actorId: string; action: CapitalSelfServiceAction } | null>(null);
  const currentBillingDocument = useMemo(() => {
    const wantsCapitalQuote = ["capital", "pending_capital_completion"].includes(woData?.status);
    const reopenedAt = (woData?.activities || []).filter((activity: any) => activity.eventKey === "work_order_reopened"
      && !activity.deletedAt && Number(activity.workflowCycle || 0) === Number(woData?.workflowCycle || 0))
      .reduce((latest: number, activity: any) => Math.max(latest, Date.parse(activity.createdAt) || 0), 0);
    return woBillingInvoices
      .filter((invoice: any) => belongsToCurrentBillingWork(invoice, reopenedAt))
      .filter((invoice: any) => wantsCapitalQuote
        ? invoice.documentKind === "capital_quote"
        : invoice.documentKind !== "capital_quote")
      .sort((a: any, b: any) =>
        new Date(b.updatedAt || b.createdAt || 0).getTime()
        - new Date(a.updatedAt || a.createdAt || 0).getTime(),
      )[0] || null;
  }, [woBillingInvoices, woData?.status, woData?.workflowCycle, woData?.activities]);
  const hasAnyLiveInvoice = woAllInvoices.length > 0 || woBillingInvoices.length > 0;
  const canInvoice = !isManager && currentUser?.canInvoice === true;
  // Historical views and VA coordinator views are explicitly read-only. VA
  // access is additionally backed by the scoped read RPCs and sync-only RPC.
  const contractorHistoryReadOnly = isVaCoordinator || (!isManager
    && (page === "history" || woData?.status === "closed"));
  const capitalStageActive = ["capital", "pending_capital_completion"].includes(woData?.status);
  const hasOpenVisit = (woData?.visits || []).some(
    (visit: { checkOutAt?: string | null }) => !visit.checkOutAt,
  );
  const invoicingComplete = Boolean(
    woData?.contractorInvoicingCompletedAt
      && woData.contractorInvoicingAssignmentVersion === woData.contractorAssignmentVersion
      && woData.contractorInvoicingWorkflowCycle === woData.workflowCycle,
  );
  const contractorInvoiceStates = woAllInvoices.filter(invoice => !invoice.priorAssignmentId && !invoice.manualContractorBill).map((invoice: any) => invoice.state);
  const contractorInvoiceSetReady = contractorInvoiceStates.some(state =>
    ["submitted", "revised", "approved", "paid"].includes(state),
  ) && !contractorInvoiceStates.some(state => ["draft", "rejected"].includes(state));
  const canFinishInvoicing = !contractorHistoryReadOnly
    && canInvoice
    && woData?.status !== "closed"
    && (woData?.billingOnly || woData?.functionalStatus === "Completed")
    && contractorInvoiceSetReady;
  const contractorCompletionControl = getContractorCompletionControl({
    isManager,
    billingOnly: woData?.billingOnly,
    fieldWorkComplete: woData?.functionalStatus === "Completed",
    workOrderStatus: woData?.status,
  });
  const contractorInvoicingGuidance = canFinishInvoicing
    ? "Every current contractor invoice is submitted. Use the final invoicing action when no more invoices are expected."
    : contractorInvoiceStates.some(state => ["draft", "rejected"].includes(state))
      ? "Submit or delete drafts and resolve rejected invoices before finishing invoicing."
      : "Create and submit the contractor invoices for this work order. Field completion is handled separately.";
  // Job-progress track runs PARALLEL to the invoice track. A contractor keeps
  // his work actions (pause / close complete / submit report / resume) as long
  // as the job itself is alive — driven by whether the WO is closed, NOT by the
  // invoice-driven status (submitting an invoice flips the WO to
  // pending_approval, which previously hid these). Capital is excluded (it has
  // its own staff flow). Pausing/closing never touches existing invoices.
  const jobOpen = !["closed", "capital", "pending_capital_completion"].includes(woData?.status);
  const fieldWorkInProgress = woData?.functionalStatus === "Work in Progress";
  const sevenElevenWorkOrderId = canonicalSevenElevenWorkOrderId(woData);
  const unrelatedIncidentWorkOrderIds = (
    woData?.incidentReuse?.relatedWorkOrderIds || []
  ).filter((workOrderId: string) =>
    canonicalSevenElevenWorkOrderId(workOrderId) !== sevenElevenWorkOrderId
  );
  const invoiceController = isInvoiceController(currentUser);
  useEffect(() => {
    if (!closeOutReview) return;
    // Run after the chooser unmounts so its focus trap/restore cannot steal
    // focus back. A WO or actor switch must not redirect a different record.
    if (detailEnabled && closeOutReview.workOrderId === selectedWO && closeOutReview.workOrderId === woData?.id
      && closeOutReview.actorId === currentUser?.id && currentUser?.active === true && isManager && !invoiceController) {
      const sections: Record<CloseOutReviewSection, string> = {
        visits: "work-order-visits", history: "work-order-activity", updates: "work-order-activity",
        documents: "work-order-documents", progress: "work-order-progress",
      };
      focusWorkOrderSection(sections[closeOutReview.section]);
    }
    setCloseOutReview(null);
  }, [closeOutReview, detailEnabled, selectedWO, woData?.id, currentUser?.id, currentUser?.active, isManager, invoiceController]);
  const hasCompleteCloseOutEvidence = !contractorInvoiceQuery.isError && !billingInvoiceQuery.isError
    && contractorInvoiceQuery.data?.hasMore === false && billingInvoiceQuery.data?.hasMore === false
    && woData?.activityPage?.hasMore === false && woData?.visitPage?.hasMore === false;
  const canCloseReopenedFollowUp = !hasOpenVisit && canCloseReopenedFollowUpWithoutBilling({
    workOrder: woData,
    contractorInvoices: woAllInvoices,
    staffInvoices: woBillingInvoices,
    isOperationalStaff: isManager,
    isInvoiceController: invoiceController,
    hasCompleteEvidence: contractorInvoiceQuery.data?.hasMore === false
      && billingInvoiceQuery.data?.hasMore === false
      && woData?.activityPage?.hasMore === false,
  });
  const canReviewInvoices = isManager && !invoiceController;
  const canReturnToField = canReturnCompletedWorkOrderToField({
    status: woData?.status,
    functionalStatus: woData?.functionalStatus,
    contractorId: woData?.contractor,
    billingOnly: woData?.billingOnly,
    isCapital: woData?.isCapital,
    isOperationalStaff: isManager,
    isInvoiceController: invoiceController,
    canManageContractorCompany: currentUser?.canManageTeam === true,
  });
  const assignmentEligibility = {
    assignmentTransferPendingVisit: woData?.assignmentTransferPendingVisit,
    isOperationalStaff: isManager,
    isInvoiceController: invoiceController,
    status: woData?.status,
    functionalStatus: woData?.functionalStatus,
    contractorId: woData?.contractor,
    billingOnly: woData?.billingOnly,
  };
  const canAssignCurrentWorkOrder = canAssignWorkOrder(assignmentEligibility);
  const canChangeCurrentAssignment = canChangeWorkOrderAssignment(assignmentEligibility);
  const visitAction = workOrderVisitAction(assignmentEligibility);
  const canSetCurrentEta = canSetWorkOrderEta(assignmentEligibility);
  const canRejectDuringDispatch = canRejectUnassignedWorkOrder({
    isOperationalStaff: isManager,
    isInvoiceController: invoiceController,
    status: woData?.status,
    functionalStatus: woData?.functionalStatus,
    contractorId: woData?.contractor,
    assignedTechnicianProfileId: woData?.assignedTechnicianProfileId,
    technicianOnJob: woData?.technicianOnJob,
    contractorAssignmentVersion: woData?.contractorAssignmentVersion,
    contractorAssignmentStartedAt: woData?.contractorAssignmentStartedAt,
    dispatchedAt: woData?.dispatchedAt,
    startTime: woData?.startTimeRaw,
    endTime: woData?.endTimeRaw,
    billingOnly: woData?.billingOnly,
    hasActiveInvoices: hasAnyLiveInvoice,
  });
  const canDuplicateForReassignment = canDuplicateWorkOrderForReassignment({
    isOperationalStaff: isManager,
    isInvoiceController: invoiceController,
    workOrderId: woData?.id,
    duplicateRootWorkOrderId: woData?.duplicateRootWorkOrderId,
    status: woData?.status,
    contractorId: woData?.contractor,
    contractorAssignmentVersion: woData?.contractorAssignmentVersion,
    billingOnly: woData?.billingOnly,
    isCapital: woData?.isCapital,
  });
  const isLoading = (key: string) => !!loadingStates[key];
  const returnToFieldDismissal = useUnsavedChangesGuard({
    scopeKey: `${currentUser?.id || ""}:${woData?.id || ""}:return-to-field`,
    enabled: returnToFieldOpen,
    dirty: returnToFieldReason.length > 0,
    busy: isLoading("returnToField_" + (woData?.id || "")),
    onClose: () => {
      setReturnToFieldOpen(false);
      setReturnToFieldReason("");
      setReturnToFieldError("");
    },
  });
  const loadingStyle = (key: string) => ({
    opacity: isLoading(key) ? 0.7 : 1,
    cursor: isLoading(key) ? "default" : "pointer",
    display: "flex",
    alignItems: "center",
    gap: 6,
  });
  const rejectingBusy = Boolean(rejectingInv
    && (busyInvId === rejectingInv.id || isLoading("rejectInvoice_" + rejectingInv.id)));
  const rejectionDismissal = useUnsavedChangesGuard({ dirty: rejectReason.length > 0,
    busy: rejectingBusy, enabled: detailEnabled && Boolean(rejectingInv),
    onClose: () => { setRejectingInv(null); setRejectReason(""); } });
  const capitalActions = <WorkOrderCapitalActions workOrderId={woData?.id} status={woData?.status}
    enabled={isManager && !invoiceController} canFlag={Boolean(woData && canFlagWorkOrderCapital(woData))}
    hasOpenVisit={hasOpenVisit} hideCloseOutActions={focused || isCapitalCloseOutWork(woData)} isLoading={isLoading} onFlag={doCapitalFlag} onDecline={doCapitalDecline}
    onResume={doCapitalResume} onComplete={() => setCapitalSelfService({ id: woData.id, actorId: currentUser.id, action: "capital_confirmed_completion" })}
    onRecordExternal={() => setCapitalSelfService({ id: woData.id, actorId: currentUser.id, action: "capital_external_handoff" })} />;
  return (
    <>
          {capitalSelfService && capitalSelfService.id === woData?.id && capitalSelfService.actorId === currentUser?.id
            && <CapitalSelfServiceModal key={`${currentUser.id}:${woData.id}:${capitalSelfService.action}`}
            workOrderId={woData.id} action={capitalSelfService.action} onClose={() => setCapitalSelfService(null)}
            onDone={receipt => { if (receipt.action === "capital_confirmed_completion") onOpenBillingForWorkOrder?.(woData.id, null); }} />}
          {/* ═════ WO DETAIL ═════ */}
          {(page === "work_orders" || page === "wo_detail" || page === "history") && selectedWO && woData && (() => {
            const repeatCount = storeHistory.length;
            const sla = slaLabel(woData);
            const slaR = slaRemaining(woData);
            const sla2 = computeSlaState(woData.responseBreachAt, woData.resolutionBreachAt, woData.startTimeRaw);
            const dates = getWorkOrderDateMeta(woData);
            const aging = getSlaAgingStyle(woData);
            const secondaryAlerts = (<>
                <DetailDisclosure focused={focused} title="Staff follow-up">
                {isManager && woData.status !== "closed" && (
                  <div className="card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "12px 16px", marginBottom: 12 }}>
                    <div>
                      <div style={{ color: T.ink, fontSize: 12, fontWeight: 800 }}>
                        {staffTodo
                          ? `On ${staffTodoOwner?.name || "staff"}'s to-do list`
                          : "Staff follow-up"}
                      </div>
                      <div style={{ color: T.subtle, fontSize: 10, marginTop: 3 }}>
                        {staffTodo
                          ? "The owner keeps this work order until it is completed or transferred."
                          : `${staffTodoCapacityUnknown ? "—" : staffMyTodoCount} of your 5 personal slots are in use.`}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {staffTodo ? (
                        <>
                          <DirectorySelect domain="staff_choices" aria-label="To-do owner" value={staffTodo.ownerId}
                            disabled={staffTodoBusy} emptyLabel="Choose owner…" selectedLabel={staffTodoOwner?.name}
                            onChange={event => { if (event.target.value) onTransferStaffTodo(woData.id, event.target.value); }} style={{ minWidth: 150 }} />
                          {staffTodo.ownerId === currentUser?.id && (
                            <button
                              type="button"
                              className="btn-soft"
                              disabled={staffTodoBusy}
                              onClick={() => onCompleteStaffTodo(woData.id)}
                            >
                              Complete to-do
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn-soft"
                          disabled={staffTodoBusy || staffTodoCapacityUnknown || staffMyTodoCount >= 5}
                          title={staffTodoCapacityUnknown ? "Your current to-do count is unavailable. Refresh and try again." : staffMyTodoCount >= 5 ? "Complete or transfer an item before adding another" : undefined}
                          onClick={() => onAddStaffTodo(woData.id)}
                          style={{ opacity: staffTodoCapacityUnknown || staffMyTodoCount >= 5 ? 0.5 : 1 }}
                        >
                          Add to my to-do
                        </button>
                      )}
                    </div>
                  </div>
                )}

                </DetailDisclosure>
                <DetailDisclosure focused={focused} title="SLA and additional alerts">
                {/* Alert stack — two-breach SLA replaces the single-deadline view */}
                {woData?.duplicateRootWorkOrderId && (
                  <div role="status" className="card" style={{ background: T.accentSoft, border: `1px solid ${T.accentRing}`, padding: "14px 20px", marginBottom: 12, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                    <div style={{ flex: "1 1 300px" }}>
                      <div style={{ fontWeight: 800, color: T.accent, fontSize: 12 }}>P1 portal reassignment copy · <span className="mono">{woData.id}</span></div>
                      <div style={{ fontSize: 11, color: T.muted, marginTop: 3 }}>
                        Use 7-Eleven WOT <span className="mono" style={{ color: T.ink, fontWeight: 700 }}>{sevenElevenWorkOrderId}</span> for every portal update and outbound invoice. The suffixed P1 reference keeps this contractor visit and its invoices separate.
                      </div>
                    </div>
                    <CopyWorkOrderButton
                      value={sevenElevenWorkOrderId}
                      onCopied={() => fire(`7-Eleven work order ${sevenElevenWorkOrderId} copied`)}
                    />
                  </div>
                )}
                {isManager && woData.incidentReuse && unrelatedIncidentWorkOrderIds.length > 0 && (
                  <div className="card" style={{ background: T.warnSoft, border: `1px solid ${T.warn}44`, padding: "14px 20px", marginBottom: 12, display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ fontSize: 20, color: T.warn, fontWeight: 800 }}>!</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, color: "#73560C", fontSize: 13 }}>
                        Reused incident number
                      </div>
                      <div style={{ fontSize: 11, color: "#73560C", marginTop: 2 }}>
                        {woData.incidentId} also appears on {unrelatedIncidentWorkOrderIds.join(", ")}.
                        {woData.incidentReuse.crossesState ? " The work orders span different states." : ""}
                        {" "}Treat each WOT as a separate call and verify the incident reference before updating 7-Eleven.
                      </div>
                    </div>
                  </div>
                )}
                {sla2 && (sla2.responseBreached || sla2.resolutionBreached) && (
                  <div className="card" style={{ background: T.dangerSoft, border: `1px solid ${T.danger}44`, padding: "14px 20px", marginBottom: 12, display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ fontSize: 22 }}>🚨</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, color: T.danger, fontSize: 13 }}>
                        {sla2.responseBreached && sla2.resolutionBreached
                          ? "SLA breached"
                          : sla2.responseBreached
                            ? "Response SLA breached"
                            : "Resolution SLA breached"}
                      </div>
                      <div style={{ fontSize: 11, color: "#8B2C20", marginTop: 2, fontWeight: 600 }}>
                        {sla2.responseBreached && sla2.resolutionBreached
                          ? "Response and resolution deadlines were both missed."
                          : sla2.responseBreached
                            ? `${Math.floor(-sla2.responseRemainingHours)}h past response/arrival deadline.`
                            : `${Math.floor(-sla2.resolutionRemainingHours)}h past resolution deadline.`}
                      </div>
                      <div style={{ fontSize: 11, color: "#8B2C20", marginTop: 2 }}>Functional status is "{woData.functionalStatus || "—"}" — update immediately to close the gap with 7-Eleven.</div>
                    </div>
                  </div>
                )}
                {sla2 && !sla2.responseMet && !sla2.responseBreached && sla2.responseRemainingHours < 1 && (
                  <div className="card" style={{ background: T.dangerSoft, border: `1px solid ${T.danger}33`, padding: "14px 20px", marginBottom: 12, display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ fontSize: 20 }}>⚠️</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, color: T.danger, fontSize: 13 }}>Response SLA at risk — {Math.round(sla2.responseRemainingHours * 60)} minutes to breach</div>
                      <div style={{ fontSize: 11, color: "#8B2C20", marginTop: 2 }}>Check in with the contractor — they need to be on site soon.</div>
                    </div>
                  </div>
                )}
                {isManager && woData.hasPendingSevenElevenSync && (
                  <div className="card" style={{ background: T.warnSoft, border: `1px solid ${T.warn}44`, padding: "14px 20px", marginBottom: 12, display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ fontSize: 20, color: T.warn, fontWeight: 800 }}>!</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, color: "#73560C", fontSize: 13 }}>
                        {woData.pendingSevenElevenSyncCount} update{woData.pendingSevenElevenSyncCount === 1 ? "" : "s"} need to be copied to the 7-Eleven portal for {sevenElevenWorkOrderId}
                      </div>
                      <div style={{ fontSize: 11, color: "#73560C", marginTop: 2 }}>Use the checkboxes in Activity after each update is entered in 7-Eleven.</div>
                    </div>
                  </div>
                )}
                {/* A stored partial deadline or the legacy no-deadline fallback. */}
                {!sla2 && sla?.severity === "breach" && (
                  <div className="card" style={{ background: T.dangerSoft, border: `1px solid ${T.danger}44`, padding: "14px 20px", marginBottom: 12, display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ fontSize: 22 }}>🚨</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, color: T.danger, fontSize: 13 }}>SLA breach — {Math.floor(-slaR.remainingHours)}h past the {woData.responseBreachAt || woData.resolutionBreachAt ? "stored deadline" : "legacy compatibility deadline"}</div>
                      <div style={{ fontSize: 11, color: "#8B2C20", marginTop: 2 }}>Functional status is "{woData.functionalStatus || "—"}" — update immediately to close the gap with 7-Eleven.</div>
                    </div>
                  </div>
                )}
                {!sla2 && sla?.severity === "critical" && (
                  <div className="card" style={{ background: T.dangerSoft, border: `1px solid ${T.danger}33`, padding: "14px 20px", marginBottom: 12, display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ fontSize: 20 }}>⚠️</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, color: T.danger, fontSize: 13 }}>SLA at risk — {Math.round(slaR.remainingHours * 60)} minutes to breach</div>
                      <div style={{ fontSize: 11, color: "#8B2C20", marginTop: 2 }}>Check in with the contractor and update functional status now.</div>
                    </div>
                  </div>
                )}
                {repeatCount >= 2 && (
                  <div className="card" style={{ background: T.warnSoft, border: `1px solid ${T.warn}33`, padding: "14px 20px", marginBottom: 12, display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ fontSize: 20 }}>🔁</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, color: T.warn, fontSize: 12 }}>Repeat visit — {repeatCount} other Store #{woData.store} work order{repeatCount !== 1 ? "s" : ""} in the loaded history{sameCategory > 0 ? ` (${sameCategory} same category in this page)` : ""}</div>
                      <div style={{ fontSize: 11, color: "#73560C", marginTop: 2 }}>{sameCategory >= 2 ? "Consider flagging for capital replacement — chronic equipment issue." : "Cross-reference previous repairs before dispatch."}</div>
                    </div>
                  </div>
                )}
                </DetailDisclosure>
            </>);
            const jobInformation = (<>
                    <DetailDisclosure focused={focused} title="Job information and equipment">
                    {/* Header card */}
                    <div className="card" style={{ padding: 24, marginBottom: 16 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
                        <span className="mono work-order-reference" style={{ color: T.danger }}>{woData.id}</span>
                        <CopyWorkOrderButton
                          value={woData.id}
                          onCopied={() => fire(`Work order ${woData.id} copied`)}
                        />
                        {woData.incidentId && <span style={{ color: T.subtle, fontSize: 12 }}>/</span>}
                        {woData.incidentId && <span className="mono" style={{ fontSize: 11, color: T.muted }}>{woData.incidentId}</span>}
                        {isManager && (
                          <button
                            type="button"
                            onClick={() => setModal("editWO")}
                            disabled={isLoading("editWO_" + woData.id)}
                            className="btn-soft"
                            style={{ ...loadingStyle("editWO_" + woData.id), marginLeft: "auto" }}
                          >
                            {isLoading("editWO_" + woData.id) ? <><BtnSpinnerDark />Saving...</> : "Edit work order"}
                          </button>
                        )}
                      </div>
                      <h1 className="work-order-location-heading" style={{ margin: 0, fontSize: 28, color: T.ink, letterSpacing: -0.2, lineHeight: 1.1 }}>
                        {[woData.store ? `Store #${woData.store}` : null, woData.city || null].filter(Boolean).join(" · ") || woData.id}
                      </h1>
                      {woData.addr && <div style={{ fontSize: 13, color: T.muted, marginTop: 4 }}>{woData.addr}</div>}
                      <div className="wo-date-grid" style={{ marginTop: 14, display: "grid", gridTemplateColumns: isVaCoordinator ? "minmax(0, 1fr)" : "repeat(3, minmax(0, 1fr))", gap: 10 }}>
                        {(isVaCoordinator ? [
                          { label: "Last updated", value: dates.updated, color: T.inkSoft, bg: T.surfaceSoft, ring: T.borderSoft },
                        ] : [
                          { label: "Created", value: dates.created, color: T.inkSoft, bg: T.surfaceSoft, ring: T.borderSoft },
                          { label: "Last updated", value: dates.updated, color: T.inkSoft, bg: T.surfaceSoft, ring: T.borderSoft },
                          { label: "SLA due", value: dates.slaDue, color: aging.color, bg: aging.bg, ring: aging.ring },
                        ]).map((item) => (
                          <div key={item.label} style={{ padding: "10px 12px", borderRadius: 10, background: item.bg, border: `1px solid ${item.ring}`, minWidth: 0 }}>
                            <div style={{ fontSize: 9, fontWeight: 800, textTransform: "uppercase", letterSpacing: 0.7, color: T.subtle, marginBottom: 4 }}>{item.label}</div>
                            <div style={{ fontSize: 11, fontWeight: 700, color: item.color, lineHeight: 1.35 }}>{item.value}</div>
                          </div>
                        ))}
                      </div>
                      <div style={{ display: "flex", gap: 7, marginTop: 14, flexWrap: "wrap" }}>
                        <Badge conf={PRIORITY[woData.priority]} />
                        <Badge conf={{
                          ...(STATUS[woData.status] || {}),
                          label: `${["pending_invoice", "pending_approval", "pending_payment"].includes(woData.status)
                            && woData.functionalStatus !== "Completed" ? "Billing" : "Portal"}: ${STATUS[woData.status]?.label || woData.status}`,
                        }} />
                        <CapitalWorkOrderBadge workOrder={woData} />
                        {woData.functionalStatus && <Badge conf={{ label: `7-Eleven FSM: ${woData.functionalStatus}`, ...FUNCTIONAL_STATUS[woData.functionalStatus] || { color: T.muted, bg: T.borderSoft } }} />}
                        {!isVaCoordinator && sla2
                          ? <SlaBadge responseBreachAt={woData.responseBreachAt} resolutionBreachAt={woData.resolutionBreachAt} responseMetAt={woData.startTimeRaw} size="sm" />
                          : !isVaCoordinator && sla && <span style={{ fontSize: 11, fontWeight: 700, color: sla.color, background: sla.bg, padding: "3px 10px", borderRadius: 20, border: `1px solid ${sla.color}22` }}>SLA: {sla.text}</span>}
                      </div>
                      {(() => {
                        const classParts = [woData.businessService, woData.category, woData.subCategory].filter(Boolean);
                        const hasClassification = classParts.length > 0;
                        const hasBody = hasClassification || woData.summary || woData.description;
                        if (!hasBody) return null;
                        return (
                          <div style={{ padding: "14px 18px", background: T.surfaceSoft, borderRadius: 12, border: `1px solid ${T.borderSoft}`, marginTop: 16 }}>
                            {hasClassification && <div style={{ fontSize: 12, color: T.subtle, marginBottom: 4, fontWeight: 600 }}>{classParts.join(" · ")}</div>}
                            {woData.summary && <div style={{ fontSize: 14, color: T.inkSoft, lineHeight: 1.6, fontWeight: 500 }}>{woData.summary}</div>}
                            {woData.description && woData.description !== woData.summary && <div style={{ fontSize: 12, color: T.muted, lineHeight: 1.6, marginTop: 8 }}>{woData.description}</div>}
                          </div>
                        );
                      })()}
                      <div className="detail-fields" style={{ display: "grid", gridTemplateColumns: isVaCoordinator ? "repeat(2, minmax(0, 1fr))" : "1fr 1fr 1fr", gap: 18, marginTop: 18 }}>
                        {(isVaCoordinator ? [
                          { l: "Technician on job", v: woData.technicianOnJob || "Not captured" },
                          { l: "Equipment make", v: woData.assetMake || "Not captured" },
                          { l: "Asset model", v: woData.assetModel || "Not captured" },
                          { l: "Serial #", v: woData.assetSerial || "Not captured" },
                        ] : [
                          { l: "Line of Service", v: woData.lineOfService || "Not set" },
                          { l: "ETA", v: formatEta(woData.eta, woData) || "Not set" },
                          ...(isManager ? [{ l: "Assigned to", v: woData.contractor ? contractorCard?.name : "Unassigned" }] : []),
                          { l: "Start time", v: woData.startTime || "Not started" },
                          // Contractors may see the AFM name, but contact details remain staff-only.
                          { l: "AFM", v: woData.afm || "—" },
                          { l: "Asset model", v: woData.assetModel || "Not captured" },
                          { l: "Serial #", v: woData.assetSerial || "Not captured" },
                          ...(isManager ? [{ l: "AFM email", v: woData.afmEmail || "—" }] : []),
                        ]).map((d, i) => (
                          <div key={i}>
                            <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 4 }}>{d.l}</div>
                            <div style={{ fontSize: 13, fontWeight: 500, color: ["Not captured", "Not set", "Not started", "Unassigned", "—"].includes(d.v) ? T.danger : T.ink }}>{d.v}</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    </DetailDisclosure>
                    <DetailDisclosure focused={focused} title="Store history">
                    {isManager && woData.store && (
                      <StoreWorkOrderHistory
                        currentWorkOrderId={woData.id}
                        storeNumber={String(woData.store)}
                        rows={storeHistoryRows}
                        totalCount={storeHistoryTotal}
                        loading={storeHistoryQuery.isFetching}
                        failed={storeHistoryQuery.isError}
                        getUser={getUser}
                        onOpenWorkOrder={(workOrderId: string) => {
                          setAiNote(null);
                          setSelectedWO(workOrderId);
                        }}
                        onViewAll={onViewStoreWorkOrders
                          ? () => onViewStoreWorkOrders(String(woData.store))
                          : undefined}
                      />
                    )}

                    </DetailDisclosure>
            </>);
            const billingDocuments = (<>
                    <DetailDisclosure focused={focused} title="Invoices, estimates and documents" id="work-order-documents">
                    {isManager && !invoiceController && <PriorContractorInvoicePanel key={`${currentUser?.id}:${woData.id}`} workOrderId={woData.id} />}
                    {!contractorHistoryReadOnly && woData.status !== "closed" && !isManager && canInvoice && (
                      <div className="card contractor-invoice-cta" style={{ padding: "16px 18px", marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 750, color: T.ink }}>Create invoice for this work order</div>
                          <div style={{ marginTop: 4, fontSize: 11, lineHeight: 1.5, color: T.muted }}>
                            Upload your invoice PDF or enter the invoice details directly in the portal.
                          </div>
                        </div>
                        <button type="button" onClick={() => openCreate(null)} className="btn-accent contractor-invoice-cta-button">
                          {woAllInvoices.length > 0 ? "Create or upload another invoice" : "Create or upload invoice"}
                        </button>
                      </div>
                    )}

                    {!contractorHistoryReadOnly && !invoiceController && (isManager || canInvoice) && (
                      <ContractorEstimatePanel
                        workOrder={woData}
                        currentUser={currentUser}
                        isManager={isManager}
                        fire={fire}
                        fmt={fmt}
                        onOpenInvoiceDraft={draft => openCreate(draft)}
                      />
                    )}

                    {contractorInvoiceStates.length > 0 && (isManager || canInvoice) && (
                      <div
                        role="status"
                        className="card"
                        style={{
                          padding: "14px 16px",
                          marginBottom: 16,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 14,
                          flexWrap: "wrap",
                          background: invoicingComplete ? T.successSoft : T.surface,
                          borderColor: invoicingComplete ? `${T.success}55` : T.border,
                        }}
                      >
                        <div style={{ flex: "1 1 280px" }}>
                          <div style={{ color: T.ink, fontSize: 12, fontWeight: 800 }}>
                            {contractorHistoryReadOnly
                              ? "Closed job invoice record"
                              : invoicingComplete
                                ? "Contractor job closed — invoicing complete"
                                : "Contractor job remains open for invoicing"}
                          </div>
                          <div style={{ color: T.muted, fontSize: 11, lineHeight: 1.5, marginTop: 3 }}>
                            {contractorHistoryReadOnly
                              ? "Invoice information is available for reference and download only."
                              : invoicingComplete
                              ? "Staff can safely continue the billing handoff. A new or corrected contractor invoice automatically reopens this step."
                              : canFinishInvoicing
                                ? "Use the final action after every contractor invoice has been submitted. P1 will still review and bill separately."
                                : contractorInvoicingGuidance}
                          </div>
                        </div>
                        {!isManager && canFinishInvoicing && !invoicingComplete && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!window.confirm("Confirm all contractor invoices for this work order have been submitted and close it on the contractor side?")) return;
                              void doFinishContractorInvoicing?.(woData.id);
                            }}
                            disabled={isLoading("finishInvoicing_" + woData.id)}
                            className="btn-primary"
                            style={loadingStyle("finishInvoicing_" + woData.id)}
                          >
                            {isLoading("finishInvoicing_" + woData.id)
                              ? <><BtnSpinner />Saving...</>
                              : "Done invoicing — close contractor job"}
                          </button>
                        )}
                      </div>
                    )}

                    {/* ─────────────── INVOICES ON THIS WORK ORDER ────────────────
                        Multi-invoice support: each visit is its own complete
                        invoice. Staff see per-invoice approve / reject / mark
                        paid / delete; contractor sees Resume on their drafts +
                        Download. The WO advances only when all live invoices
                        are approved/paid (logic lives in useWorkOrders). */}
                    {woAllInvoices.length > 0 && (
                      <div className="card wo-invoice-list" style={{ padding: 0, marginBottom: 16, overflow: "hidden" }}>
                        <div className="wo-invoice-list-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 18px", borderBottom: `1px solid ${T.borderSoft}`, background: T.surfaceSoft }}>
                          <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle }}>
                            {woAllInvoices.length} invoice{woAllInvoices.length === 1 ? "" : "s"} on this work order
                          </div>
                          {!isManager && canInvoice && woData.status !== "closed" && (
                            <button onClick={() => openCreate(null)} className="btn-accent wo-invoice-action" style={{ padding: "7px 12px", fontSize: 11 }}>+ Create or upload invoice</button>
                          )}
                        </div>
                        {woAllInvoices
                          .slice()
                          .sort((a: any, b: any) => (a.invoiceDate || "").localeCompare(b.invoiceDate || ""))
                          .map((inv: any, idx: number) => {
                            const isMyDraft = !contractorHistoryReadOnly && inv.state === "draft" && (
                              inv.contractor === (currentUser?.contractorAccountId || currentUser?.id)
                              || isManager
                            );
                            const isMyRejectedInvoice = !contractorHistoryReadOnly && canEditRejectedContractorInvoice(
                              inv,
                              currentUser,
                              isManager,
                            );
                            const canDeleteInvoice = !contractorHistoryReadOnly && (
                              isManager || canDeleteOwnContractorInvoice(
                                inv,
                                currentUser,
                                isManager,
                              )
                            );
                            const stateLabel = ({ draft: "Draft", submitted: "Submitted", revised: "Revised", approved: "Approved", rejected: "Rejected", paid: "Entered in QuickBooks" } as any)[inv.state] || inv.state;
                            const stateColor = (
                              inv.state === "paid" ? T.success :
                              inv.state === "approved" ? T.accent :
                              inv.state === "rejected" ? T.danger :
                              inv.state === "draft" ? T.subtle : T.warn
                            );
                            const stateBg = (
                              inv.state === "paid" ? T.successSoft :
                              inv.state === "approved" ? T.accentSoft :
                              inv.state === "rejected" ? T.dangerSoft :
                              inv.state === "draft" ? T.surfaceSoft : T.warnSoft
                            );
                            const rowBusy = busyInvId === inv.id;
                            const invoiceMenuKey = String(inv.id || inv.num);
                            const invoiceMenuOpen = invoiceMenuId === invoiceMenuKey;
                            return (
                              <div key={inv.id || inv.num} className="wo-invoice-row" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "14px 18px", borderBottom: idx < woAllInvoices.length - 1 ? `1px solid ${T.borderSoft}` : "none", flexWrap: "wrap" }}>
                                <div className="wo-invoice-row-main" style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                                    <span className="mono" style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>#{inv.num}</span>
                                    {inv.contractorName && <span style={{ fontSize: 11, color: T.muted, overflowWrap: "anywhere" }}>{inv.contractorName}</span>}
                                    {(inv.priorAssignmentId || inv.manualContractorBill) && <span className="text-xs">{inv.manualContractorBill ? "Staff-verified manual bill" : "Previous contractor bill"} · current assignment unchanged</span>}
                                    <span style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, color: stateColor, background: stateBg, border: `1px solid ${stateColor}33`, padding: "2px 8px", borderRadius: 999 }}>{stateLabel}</span>
                                    <span className="mono" style={{ fontSize: 12, color: T.muted }}>{fmt(inv.total || 0)}</span>
                                    {inv.invoiceDate && <span style={{ fontSize: 11, color: T.subtle }}>{inv.invoiceDate}</span>}
                                  </div>
                                  {inv.state === "rejected" && (inv.rejectionReason || inv.reason) && (
                                    <div style={{ fontSize: 11, color: T.danger, marginTop: 4, lineHeight: 1.45 }}><strong>Rejected:</strong> {inv.rejectionReason || inv.reason}</div>
                                  )}
                                </div>
                                <div className="wo-invoice-actions" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                  <button onClick={() => viewInvoice(inv)} className="btn-soft wo-invoice-action" style={{ padding: "6px 10px", fontSize: 11 }}>View</button>
                                  {inv.state !== "draft" && (
                                    <button onClick={() => doDownloadInvoice && doDownloadInvoice(inv)} disabled={pdfBusy} className="btn-soft wo-invoice-action" style={{ padding: "6px 10px", fontSize: 11 }}>Download</button>
                                  )}
                                  {isMyDraft && !isManager && (
                                    <button onClick={() => openCreate(inv)} className="btn-accent wo-invoice-action" style={{ padding: "6px 10px", fontSize: 11 }}>Resume</button>
                                  )}
                                  {isMyRejectedInvoice && (
                                    <button onClick={() => openCreate(inv)} className="btn-accent wo-invoice-action" style={{ padding: "6px 10px", fontSize: 11 }}>Edit and resubmit</button>
                                  )}
                                  {canReviewInvoices && (inv.state === "submitted" || inv.state === "revised") && (
                                    <>
                                      <button
                                        onClick={() => approveInvoice(inv)}
                                        disabled={rowBusy || isLoading("approveInvoice_" + inv.id)}
                                        className="btn-accent wo-invoice-action"
                                        style={{ padding: "6px 10px", fontSize: 11, opacity: rowBusy ? 0.7 : 1, cursor: rowBusy ? "default" : "pointer" }}
                                      >{rowBusy || isLoading("approveInvoice_" + inv.id) ? <><BtnSpinner />Approving…</> : "Approve"}</button>
                                      {onApproveAndGoToBilling && (
                                        <button
                                          onClick={() => approveInvoice(inv, true)}
                                          disabled={rowBusy || isLoading("approveInvoice_" + inv.id)}
                                          className="btn-primary wo-invoice-action"
                                          style={{ padding: "6px 10px", fontSize: 11, opacity: rowBusy ? 0.7 : 1, cursor: rowBusy ? "default" : "pointer" }}
                                        >Approve &amp; go to Billing</button>
                                      )}
                                      <button onClick={() => { setRejectingInv(inv); setRejectReason(""); }} className="btn-soft wo-invoice-action" style={{ padding: "6px 10px", fontSize: 11, color: T.danger, borderColor: `${T.danger}44` }}>Reject</button>
                                    </>
                                  )}
                                  {canReviewInvoices && inv.state === "rejected" && doRetractInvoiceRejection && (
                                    <button onClick={() => setRetractingInvId(inv.id)} className="btn-accent wo-invoice-action" style={{ padding: "6px 10px", fontSize: 11 }}>Undo rejection</button>
                                  )}
                                  {canDeleteInvoice && (
                                    <button onClick={() => setDeletingInvId(inv.id)} className="btn-soft wo-invoice-action" style={{ padding: "6px 10px", fontSize: 11, color: T.danger, borderColor: `${T.danger}44` }}>Delete</button>
                                  )}
                                </div>
                                <div className="wo-invoice-mobile-actions" style={{ display: "none", position: "relative", flexShrink: 0 }}>
                                  {inv.state !== "draft" && (
                                    <button
                                      type="button"
                                      onClick={() => doDownloadInvoice && doDownloadInvoice(inv)}
                                      disabled={pdfBusy}
                                      className="btn-soft wo-invoice-mobile-primary-action"
                                    >
                                      {pdfBusy ? "Preparing..." : "Download"}
                                    </button>
                                  )}
                                  {isMyDraft && !isManager && (
                                    <button type="button" onClick={() => openCreate(inv)} className="btn-accent wo-invoice-mobile-primary-action">Resume</button>
                                  )}
                                  {isMyRejectedInvoice && (
                                    <button type="button" onClick={() => openCreate(inv)} className="btn-accent wo-invoice-mobile-primary-action">Edit &amp; resubmit</button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setInvoiceMenuId(invoiceMenuOpen ? null : invoiceMenuKey)}
                                    aria-label={`Invoice ${inv.num} actions`}
                                    style={{ width: 40, height: 40, borderRadius: 10, border: `1px solid ${T.borderSoft}`, background: T.surface, color: T.ink, cursor: "pointer", fontSize: 20, lineHeight: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}
                                  >⋮</button>
                                  {invoiceMenuOpen && (
                                    <>
                                      <div className="wo-invoice-mobile-menu-backdrop" onClick={() => setInvoiceMenuId(null)} style={{ position: "fixed", inset: 0, zIndex: 42 }} />
                                      <div className="wo-invoice-mobile-menu" style={{ position: "absolute", top: 44, right: 0, zIndex: 43, minWidth: 156, background: T.surface, border: `1px solid ${T.border}`, borderRadius: 12, boxShadow: "0 10px 28px rgba(31,30,28,0.16)", overflow: "hidden" }}>
                                        <button onClick={() => viewInvoice(inv)} style={{ display: "block", width: "100%", textAlign: "left", padding: "12px 14px", background: "none", border: "none", borderBottom: `1px solid ${T.borderSoft}`, cursor: "pointer", fontSize: 13, color: T.ink, fontFamily: "inherit" }}>View</button>
                                        {inv.state !== "draft" && (
                                          <button onClick={() => { setInvoiceMenuId(null); if (doDownloadInvoice) doDownloadInvoice(inv); }} disabled={pdfBusy} style={{ display: "block", width: "100%", textAlign: "left", padding: "12px 14px", background: "none", border: "none", borderBottom: `1px solid ${T.borderSoft}`, cursor: pdfBusy ? "default" : "pointer", fontSize: 13, color: T.ink, fontFamily: "inherit", opacity: pdfBusy ? 0.6 : 1 }}>Download</button>
                                        )}
                                        {isMyDraft && !isManager && (
                                          <button onClick={() => { setInvoiceMenuId(null); openCreate(inv); }} style={{ display: "block", width: "100%", textAlign: "left", padding: "12px 14px", background: "none", border: "none", borderBottom: `1px solid ${T.borderSoft}`, cursor: "pointer", fontSize: 13, color: T.ink, fontFamily: "inherit" }}>Resume</button>
                                        )}
                                        {isMyRejectedInvoice && (
                                          <button onClick={() => { setInvoiceMenuId(null); openCreate(inv); }} style={{ display: "block", width: "100%", textAlign: "left", padding: "12px 14px", background: "none", border: "none", borderBottom: `1px solid ${T.borderSoft}`, cursor: "pointer", fontSize: 13, color: T.accent, fontFamily: "inherit", fontWeight: 600 }}>Edit and resubmit</button>
                                        )}
                                        {canReviewInvoices && (inv.state === "submitted" || inv.state === "revised") && (
                                          <>
                                            <button onClick={() => { setInvoiceMenuId(null); void approveInvoice(inv); }} disabled={rowBusy || isLoading("approveInvoice_" + inv.id)} style={{ display: "block", width: "100%", textAlign: "left", padding: "12px 14px", background: "none", border: "none", borderBottom: `1px solid ${T.borderSoft}`, cursor: rowBusy ? "default" : "pointer", fontSize: 13, color: T.ink, fontFamily: "inherit", opacity: rowBusy ? 0.6 : 1 }}>Approve</button>
                                            {onApproveAndGoToBilling && (
                                              <button onClick={() => { setInvoiceMenuId(null); void approveInvoice(inv, true); }} disabled={rowBusy || isLoading("approveInvoice_" + inv.id)} style={{ display: "block", width: "100%", textAlign: "left", padding: "12px 14px", background: "none", border: "none", borderBottom: `1px solid ${T.borderSoft}`, cursor: rowBusy ? "default" : "pointer", fontSize: 13, color: T.accent, fontFamily: "inherit", fontWeight: 600, opacity: rowBusy ? 0.6 : 1 }}>Approve &amp; go to Billing</button>
                                            )}
                                            <button onClick={() => { setInvoiceMenuId(null); setRejectingInv(inv); setRejectReason(""); }} style={{ display: "block", width: "100%", textAlign: "left", padding: "12px 14px", background: "none", border: "none", borderBottom: `1px solid ${T.borderSoft}`, cursor: "pointer", fontSize: 13, color: T.danger, fontFamily: "inherit" }}>Reject</button>
                                          </>
                                        )}
                                        {canReviewInvoices && inv.state === "rejected" && doRetractInvoiceRejection && (
                                          <button onClick={() => { setInvoiceMenuId(null); setRetractingInvId(inv.id); }} style={{ display: "block", width: "100%", textAlign: "left", padding: "12px 14px", background: "none", border: "none", borderBottom: `1px solid ${T.borderSoft}`, cursor: "pointer", fontSize: 13, color: T.accent, fontFamily: "inherit" }}>Undo rejection and approve</button>
                                        )}
                                        {canDeleteInvoice && (
                                          <button onClick={() => { setInvoiceMenuId(null); setDeletingInvId(inv.id); }} style={{ display: "block", width: "100%", textAlign: "left", padding: "12px 14px", background: "none", border: "none", cursor: "pointer", fontSize: 13, color: T.danger, fontFamily: "inherit" }}>Delete</button>
                                        )}
                                      </div>
                                    </>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    )}

                    </DetailDisclosure>
            </>);
            const administrativeRecords = (<>
                    <DetailDisclosure focused={focused} title="Administrative records">
                    {/* Keep the staff-only soft-delete separate from the header's
                        Edit work order action so it is not a primary control. */}
                    {isManager && (
                      <div style={{ marginBottom: 16, paddingTop: 2, borderTop: `1px solid ${T.borderSoft}`, display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap" }}>
                        <button onClick={() => setModal("deleteWO")} disabled={isLoading("deleteWO_" + woData.id)} style={{ marginTop: 12, background: "none", border: "none", color: T.danger, fontSize: 12, fontWeight: 600, cursor: isLoading("deleteWO_" + woData.id) ? "default" : "pointer", fontFamily: "inherit", padding: "4px 2px", textDecoration: "underline", textUnderlineOffset: 3, opacity: isLoading("deleteWO_" + woData.id) ? 0.7 : 1, display: "flex", alignItems: "center", gap: 6 }}>
                          {isLoading("deleteWO_" + woData.id) ? <><BtnSpinnerDark />Deleting...</> : "Delete work order"}
                        </button>
                      </div>
                    )}

                    {/* Technician on Job — contractor picks who was on site (text
                        snapshot, optional). Staff see it read-only. Locked at closed
                        (Completion Record carries it then). */}
                    {isManager && (woData.assignmentHistory || []).length > 0 && (
                      <div className="card" style={{ padding: 18, marginBottom: 16 }}>
                        <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 6 }}>
                          Prior assignment history
                        </div>
                        <div style={{ fontSize: 12, color: T.muted, lineHeight: 1.5, marginBottom: 12 }}>
                          Staff-only archive. Contractors cannot query these records or prior assignment artifacts.
                        </div>
                        {(woData.assignmentHistory || []).map((assignment: any) => {
                          const snapshot = assignment.workflowSnapshot || {};
                          const details = [
                            ["ETA", snapshot.eta],
                            ["Started", snapshot.startTime],
                            ["Completed", snapshot.endTime],
                            ["Technician", snapshot.technicianOnJob],
                            ["Equipment make", snapshot.assetMake],
                            ["Asset model", snapshot.assetModel],
                            ["Serial number", snapshot.assetSerial],
                            ["Asset year", snapshot.assetYear],
                            ["Resolution", snapshot.resolutionCode],
                            ["Part needed", snapshot.partNeeded],
                            ["Part ETA", snapshot.partEta],
                            ["Invoice total", snapshot.invoiceTotal != null ? fmt(Number(snapshot.invoiceTotal)) : null],
                            ["Repair quote", snapshot.repairQuote != null ? fmt(Number(snapshot.repairQuote)) : null],
                            ["Install quote", snapshot.installQuote != null ? fmt(Number(snapshot.installQuote)) : null],
                          ].filter(([, value]) => value !== null && value !== undefined && value !== "");
                          return (
                            <details key={assignment.id} style={{ borderTop: `1px solid ${T.borderSoft}`, padding: "12px 0" }}>
                              <summary style={{ cursor: "pointer", color: T.ink, fontSize: 12, fontWeight: 700 }}>
                                <DirectoryProfileName id={assignment.contractorId} company fallback="Former contractor" />
                                {" to "}{assignment.nextContractorId ? <DirectoryProfileName id={assignment.nextContractorId} company /> : "Unassigned"}
                                <span style={{ color: T.subtle, fontWeight: 500, marginLeft: 8 }}>
                                  {new Date(assignment.assignmentEndedAt).toLocaleString("en-US", {
                                    month: "short",
                                    day: "numeric",
                                    year: "numeric",
                                    hour: "numeric",
                                    minute: "2-digit",
                                  })}
                                </span>
                              </summary>
                              {details.length > 0 && (
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginTop: 12 }}>
                                  {details.map(([label, value]) => (
                                    <div key={String(label)}>
                                      <div style={{ fontSize: 9, fontWeight: 700, textTransform: "uppercase", color: T.subtle, marginBottom: 2 }}>{label}</div>
                                      <div style={{ fontSize: 12, color: T.inkSoft, overflowWrap: "anywhere" }}>{String(value)}</div>
                                    </div>
                                  ))}
                                </div>
                              )}
                              {(snapshot.resolutionNotes || snapshot.capitalNotes) && (
                                <div style={{ marginTop: 12, color: T.inkSoft, fontSize: 12, lineHeight: 1.5 }}>
                                  {snapshot.resolutionNotes || snapshot.capitalNotes}
                                </div>
                              )}
                            </details>
                          );
                        })}
                      </div>
                    )}

                    </DetailDisclosure>
            </>);
            return (
              <div style={{ animation: "fadeUp 0.25s" }}>
                {props.paginationError && (
                  <div role="alert" style={{ color: T.danger, marginBottom: 12, fontSize: 12 }}>
                    Could not load more history. {safeErrorMessage(props.paginationError)} Use Load more to retry, or refresh the work order.
                  </div>
                )}
                <div className="mb-4 flex flex-wrap justify-between gap-2">
                  <button
                    type="button"
                    aria-label="Back to previous view"
                    onClick={() => onBackFromWorkOrder?.()}
                    className="btn-soft"
                    style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 36, padding: "7px 12px", borderRadius: 999, fontSize: 11, color: T.muted }}
                  >
                    <Ico d="M15 18l-6-6 6-6" size={14} /> Back
                  </button>
                  {!focused && <AttachmentsButton />}
                  <button type="button" className="btn-soft min-h-11" onClick={() => setLayoutOverride({ id: selectedWO, focused: !focused })}>
                    {focused ? "Show full details" : "Show simplified details"}
                  </button>
                </div>

                {focused && <FocusedWorkOrderHeader workOrder={woData} eta={formatEta(woData.eta, woData)} />}
                <CapitalReviewPanel key={`capital-review:${currentUser.id}:${woData.id}`} workOrderId={woData.id} />
                {isManager && !invoiceController && <WorkOrderCloseOutPanel
                  key={`close-out:${currentUser.id}:${woData.id}:${currentUser.role}:${currentUser.active}:${(currentUser.staffPermissions || []).join(",")}`}
                  workOrder={woData} hasCompleteEvidence={hasCompleteCloseOutEvidence}
                  hasStaffDocuments={woBillingInvoices.length > 0} hasAnyDocuments={hasAnyLiveInvoice}
                  hasUnresolvedContractorInvoices={woAllInvoices.some(invoice => !["approved", "paid"].includes(invoice.state))}
                  canCloseFollowUp={canCloseReopenedFollowUp} billingDocument={currentBillingDocument}
                  capitalDocuments={woBillingInvoices.map(invoice => ({ ...invoice,
                    submissionRecorded: (woData.activities || []).some(activity => !activity.deletedAt
                      && activity.eventKey === "capital_quote_submitted" && activity.eventData?.invoiceId === invoice.id
                      && Number(activity.workflowCycle || 0) === Number(woData.workflowCycle || 0)),
                  }))}
                  onCapitalDone={outcome => { setSelectedWO(null); setPage(outcome === "billed" ? "history" : "billing"); }}
                  onOpenBilling={onOpenBillingForWorkOrder}
                  onReviewSection={(workOrderId, section) => setCloseOutReview({ workOrderId, section, actorId: currentUser.id })}
                  onCloseFollowUp={props.onCloseReopenedFollowUp}
                  onCloseWithoutInvoice={props.onCloseOutWithoutInvoice}
                  canLoadMoreHistory={Boolean(woData.activityPage?.hasMore || woData.visitPage?.hasMore)}
                  historyLoading={loadingMoreActivities || loadingMoreVisits}
                  onLoadMoreHistory={async () => {
                    if (woData.activityPage?.hasMore) await onLoadMoreActivities?.();
                    if (woData.visitPage?.hasMore) await onLoadMoreVisits?.();
                  }} />}
                {isManager && !invoiceController && <ExternalBillingPanel key={woData.id} workOrderId={woData.id}
                  status={woData.status} workflowCycle={woData.workflowCycle} showActions={!focused && !isCapitalCloseOutWork(woData)} />}
                {isManager && !invoiceController && <LinkedBillingPanel key={`linked-${woData.id}`} workOrderId={woData.id}
                  status={woData.status} showActions={!focused && !isCapitalCloseOutWork(woData)} onOpenWorkOrder={id => { setSelectedWO(id); setPage("wo_detail"); }} />}
                {isManager && woData.billingOnly && (
                  <div role="status" className="card" style={{ padding: "12px 16px", marginBottom: 12, background: "#FFFBEB", borderColor: "#F59E0B" }}>
                    <div style={{ color: "#92400E", fontSize: 12, fontWeight: 800 }}>Billing only · do not dispatch</div>
                    <div style={{ color: "#A16207", fontSize: 10, marginTop: 3 }}>
                      This work order was sent directly to Ready to Bill. Contractor assignment and dispatch notifications are disabled.
                    </div>
                  </div>
                )}

                {woData.status === "closed" && isManager && !invoiceController && (
                  <div className="card" style={{ padding: "14px 16px", marginBottom: 12, background: T.surface, border: `1px solid ${T.accentRing}`, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
                    <div style={{ flex: "1 1 280px" }}>
                      <div style={{ color: T.ink, fontSize: 13, fontWeight: 800 }}>This work order is closed</div>
                      <div style={{ color: T.muted, fontSize: 11, lineHeight: 1.5, marginTop: 3 }}>
                        Reopen it only when field work must resume or billing needs correction. A purpose and audit reason are required.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRequestReopen?.(woData)}
                      disabled={isLoading("reopen_" + woData.id)}
                      className="btn-primary"
                      style={loadingStyle("reopen_" + woData.id)}
                    >
                      {isLoading("reopen_" + woData.id)
                        ? <><BtnSpinner />Reopening...</>
                        : "Reopen work order"}
                    </button>
                  </div>
                )}

                {canReturnToField && (
                  <div className="card" style={{ padding: "14px 16px", marginBottom: 12, background: T.surface, border: `1px solid ${T.accentRing}`, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
                    <div style={{ flex: "1 1 280px" }}>
                      <div style={{ color: T.ink, fontSize: 13, fontWeight: 800 }}>Field work is marked complete</div>
                      <div style={{ color: T.muted, fontSize: 11, lineHeight: 1.5, marginTop: 3 }}>
                        If another visit is required, return this job to field work. Existing invoices and visit history stay unchanged, and a reason is recorded.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReturnToFieldReason("");
                        setReturnToFieldError("");
                        setReturnToFieldOpen(true);
                      }}
                      disabled={isLoading("returnToField_" + woData.id)}
                      className="btn-primary"
                      style={loadingStyle("returnToField_" + woData.id)}
                    >
                      {isLoading("returnToField_" + woData.id)
                        ? <><BtnSpinner />Returning...</>
                        : "Return to field work"}
                    </button>
                  </div>
                )}

                {contractorHistoryReadOnly && (
                  <div role="status" className="card" style={{ padding: "12px 16px", marginBottom: 12, background: T.surfaceSoft, borderColor: T.borderSoft }}>
                    <div style={{ color: T.ink, fontSize: 12, fontWeight: 800 }}>{isVaCoordinator ? "VA coordinator · read only" : "Closed job · read only"}</div>
                    <div style={{ color: T.muted, fontSize: 11, lineHeight: 1.5, marginTop: 3 }}>
                      {isVaCoordinator
                        ? "Open work orders, equipment details, field notes, photos, and the 7-Eleven update queue are available. You may add attributed queue updates and confirm them after copying to 7-Eleven. Work-order edits, billing, NTE, margins, contractor pricing, and invoice tools remain unavailable."
                        : "This record remains available for reference. Work-order, invoice, note, photo, part, and assignment changes are disabled here."}
                    </div>
                  </div>
                )}

                {!isVaCoordinator && !focused && secondaryAlerts}
                <div className={focused ? "grid min-w-0 gap-4" : "detail-two-col"} style={focused ? undefined : { display: "grid", gridTemplateColumns: "1fr 320px", gap: 20 }}>
                  <div className="min-w-0">
                    {!focused && jobInformation}
                    {!isVaCoordinator && !woData.billingOnly && <ReceivingDispatchStatus key={`${woData.id}:${woData.contractorAssignmentVersion}`} profile={currentUser}
                      workOrderId={woData.id} assignmentVersion={woData.contractorAssignmentVersion} />}

                    {/* Actions */}
                    {!isVaCoordinator && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
                      <DetailDisclosure focused={focused} title="Dispatch and billing actions">
                      {woData.status === "unassigned" && isManager && !invoiceController && (
                        <button
                          onClick={() => doStraightToBilling(woData.id)}
                          disabled={isLoading("straightToBilling_" + woData.id)}
                          className="btn-accent"
                          style={loadingStyle("straightToBilling_" + woData.id)}
                        >
                          {isLoading("straightToBilling_" + woData.id)
                            ? <><BtnSpinnerDark />Moving...</>
                            : "Straight to Billing"}
                        </button>
                      )}
                      {isManager
                        && !invoiceController
                        && woData.status !== "closed"
                        && !(woData.isCapital && woData.status === "completed")
                        && onOpenBillingForWorkOrder && (
                        <button
                          type="button"
                          onClick={() => onOpenBillingForWorkOrder(woData.id, currentBillingDocument?.id || null)}
                          className="btn-primary"
                        >
                          {currentBillingDocument
                            ? currentBillingDocument.documentKind === "capital_quote"
                              ? "Open capital quote"
                              : "Open P1 to 7-Eleven invoice"
                            : woData.status === "capital"
                              ? "Create capital quote"
                              : "Create P1 to 7-Eleven invoice"}
                        </button>
                      )}
                      {canAssignCurrentWorkOrder && <DirectorySelect domain="assignable_contractors" value=""
                        emptyLabel={isLoading("assign_" + woData.id) ? "Assigning…" : "Assign to contractor…"}
                        disabled={isLoading("assign_" + woData.id)} style={{ width: 240 }}
                        onChange={event => { if (event.target.value) void doAssign(woData.id, event.target.value); }} />}
                      {canRejectDuringDispatch && (
                        <button
                          type="button"
                          onClick={() => setModal("rejectUnassignedWO")}
                          disabled={isLoading("rejectUnassignedWO_" + woData.id)}
                          className="btn-soft"
                          style={{
                            ...loadingStyle("rejectUnassignedWO_" + woData.id),
                            color: T.danger,
                            borderColor: `${T.danger}55`,
                          }}
                        >
                          {isLoading("rejectUnassignedWO_" + woData.id)
                            ? <><BtnSpinnerDark />Rejecting...</>
                            : "Reject work order"}
                        </button>
                      )}
                      {canChangeCurrentAssignment && (
                        <>
                          <button onClick={() => { setReassignTarget(woData.contractor || ""); setModal("reassign"); }} disabled={isLoading("reassign_" + woData.id)} className="btn-soft" style={loadingStyle("reassign_" + woData.id)}>
                            {isLoading("reassign_" + woData.id) ? <><BtnSpinnerDark />Reassigning...</> : "Reassign"}
                          </button>
                          <button onClick={() => setModal("unassign")} disabled={isLoading("unassign_" + woData.id)} className="btn-soft" style={loadingStyle("unassign_" + woData.id)}>
                            {isLoading("unassign_" + woData.id) ? <><BtnSpinnerDark />Unassigning...</> : "Unassign"}
                          </button>
                        </>
                      )}
                      {canDuplicateForReassignment && (
                        <button
                          type="button"
                          onClick={() => setModal("duplicateForReassignment")}
                          disabled={isLoading("duplicateForReassignment_" + woData.id)}
                          className="btn-soft"
                          style={loadingStyle("duplicateForReassignment_" + woData.id)}
                        >
                          {isLoading("duplicateForReassignment_" + woData.id)
                            ? <><BtnSpinnerDark />Duplicating...</>
                            : "Duplicate for reassignment"}
                        </button>
                      )}
                      </DetailDisclosure>
                      {!contractorHistoryReadOnly
                        && !invoiceController
                        && capitalStageActive
                        && hasOpenVisit && (
                        <button onClick={() => setModal("pauseWork")} disabled={isLoading("pauseWork_" + woData.id)} className="btn-accent" style={loadingStyle("pauseWork_" + woData.id)}>
                          {isLoading("pauseWork_" + woData.id) ? <><BtnSpinner />Clocking out...</> : "Clock out for capital review"}
                        </button>
                      )}
                      {!contractorHistoryReadOnly && visitAction === "start" && (
                        <>
                          {canSetCurrentEta && (
                            <button onClick={() => setModal("setEta")} disabled={isLoading("setEta_" + woData.id)} className="btn-soft" style={loadingStyle("setEta_" + woData.id)}>
                              {isLoading("setEta_" + woData.id) ? <><BtnSpinnerDark />Setting...</> : "Set ETA"}
                            </button>
                          )}
                          <button onClick={() => setModal("startWork")} disabled={isLoading("startWork_" + woData.id)} className="btn-accent" style={loadingStyle("startWork_" + woData.id)}>
                            {isLoading("startWork_" + woData.id) ? <><BtnSpinner />Starting...</> : "Start work"}
                          </button>
                        </>
                      )}
                      {/* Field completion is independent of invoice permission.
                          Invoice-capable technicians retain the separate invoice
                          workflow after marking the field work complete. */}
                      {!contractorHistoryReadOnly && !isManager && jobOpen && fieldWorkInProgress && !woData.assignmentTransferPendingVisit && !["assigned", "parts"].includes(woData.status) && (
                        <>
                          {woData.functionalStatus === "Work in Progress" && (
                            <button onClick={() => setModal("pauseWork")} disabled={isLoading("pauseWork_" + woData.id)} className="btn-soft" style={loadingStyle("pauseWork_" + woData.id)}>
                              {isLoading("pauseWork_" + woData.id) ? <><BtnSpinnerDark />Pausing...</> : "Pause (parts)"}
                            </button>
                          )}
                          <button type="button" onClick={() => setModal("workReport")} className="btn-soft">
                            Submit work report
                          </button>
                          {contractorCompletionControl.visible && (
                            <button
                              type="button"
                              onClick={() => setModal("closeComplete")}
                              disabled={isLoading("closeComplete_" + woData.id)}
                              className="btn-primary"
                              style={{
                                ...loadingStyle("closeComplete_" + woData.id),
                                opacity: isLoading("closeComplete_" + woData.id) ? 0.58 : 1,
                                cursor: isLoading("closeComplete_" + woData.id) ? "default" : "pointer",
                              }}
                            >
                              {isLoading("closeComplete_" + woData.id)
                                ? <><BtnSpinner />Completing...</>
                                : "Mark work complete"}
                            </button>
                          )}
                        </>
                      )}
                      {isManager
                        && !woData.assignmentTransferPendingVisit
                        && woData.functionalStatus === "Work in Progress"
                        && ["wip", "pending_invoice", "pending_approval"].includes(woData.status) && (
                        <button onClick={() => setModal("pauseWork")} disabled={isLoading("pauseWork_" + woData.id)} className="btn-soft" style={loadingStyle("pauseWork_" + woData.id)}>
                          {isLoading("pauseWork_" + woData.id) ? <><BtnSpinnerDark />Pausing...</> : "Pause (parts)"}
                        </button>
                      )}
                      {!focused && capitalActions}
                      {!contractorHistoryReadOnly && (visitAction === "resume" || visitAction === "receiving_start") && (
                        <button onClick={() => setModal("startWork")} disabled={isLoading("startWork_" + woData.id)} className="btn-accent" style={loadingStyle("startWork_" + woData.id)}>
                          {isLoading("startWork_" + woData.id) ? <><BtnSpinner />Resuming...</> : woData.assignmentTransferPendingVisit ? "Start new visit after transfer" : "Resume work"}
                        </button>
                      )}
                      <DetailDisclosure focused={focused} title="Completion and billing handoff">
                      {woData.status === "completed" && isManager && (
                        <button onClick={() => doMoveToInvoice(woData.id)} disabled={isLoading("moveToInvoice_" + woData.id)} className="btn-accent" style={loadingStyle("moveToInvoice_" + woData.id)}>
                          {isLoading("moveToInvoice_" + woData.id) ? <><BtnSpinner />Updating...</> : "Portal updated - pending 7-Eleven submission"}
                        </button>
                      )}
                      {/* Exception closures keep distinct audit meanings. External
                          billing is recorded in the staff-only panel above;
                          portal invoices close through the normal Billing flow. */}
                      {!focused && canCloseReopenedFollowUp && !isCapitalCloseOutWork(woData) && (
                        <button
                          type="button"
                          onClick={() => setModal("closeReopenedFollowUp")}
                          disabled={isLoading("closeReopenedFollowUp_" + woData.id)}
                          className="btn-primary"
                          style={loadingStyle("closeReopenedFollowUp_" + woData.id)}
                        >
                          {isLoading("closeReopenedFollowUp_" + woData.id)
                            ? <><BtnSpinnerDark />Closing...</>
                            : "Close follow-up — no additional billing"}
                        </button>
                      )}
                      {!focused && isManager && !isCapitalCloseOutWork(woData) && woData.status !== "closed" && !hasAnyLiveInvoice && (
                        <button onClick={() => setModal("closeWithoutInvoice")} disabled={isLoading("closeWithoutInvoice_" + woData.id)} className="btn-primary" style={loadingStyle("closeWithoutInvoice_" + woData.id)}>
                          {isLoading("closeWithoutInvoice_" + woData.id) ? <><BtnSpinnerDark />Closing...</> : "Close — no invoice"}
                        </button>
                      )}
                      {/* Closed job: invoice download remains available. Reopen is
                          deliberately prominent in the closed-state banner. */}
                      {woData.status === "closed" && woInvoices[0] && <button onClick={() => doDownloadInvoice(woInvoices[0])} disabled={pdfBusy} className="btn-accent" style={{ opacity: pdfBusy ? 0.6 : 1, cursor: pdfBusy ? "default" : "pointer" }}>Download Invoice PDF</button>}

                      </DetailDisclosure>
                    </div>}

                    {!isManager && !isVaCoordinator && woData.status === "pending_capital_completion" && (
                      <div role="status" className="card" style={{ padding: "14px 16px", marginBottom: 16, background: T.warnSoft, borderColor: `${T.warn}44` }}>
                        <div style={{ fontSize: 12, fontWeight: 800, color: T.ink }}>{woData.functionalStatus === "Completed" ? "Field work is complete" : "Capital work is waiting for P1 authorization"}</div>
                        <div style={{ marginTop: 4, fontSize: 11, lineHeight: 1.5, color: T.muted }}>
                          {woData.functionalStatus === "Completed"
                            ? "P1 is handling the remaining capital close-out and billing. No new field visit is requested by this status."
                            : hasOpenVisit
                            ? "Clock out the current visit first. P1 can then record 7-Eleven approval and release the next field visit."
                            : "P1 must record 7-Eleven approval before the contractor can start the next field visit. This hold cannot be bypassed from a contractor account."}
                        </div>
                      </div>
                    )}

                    {!isVaCoordinator && !focused && billingDocuments}
                    {/* Reject-invoice confirmation modal — staff-only, reason required. */}
                    {rejectingInv && (
                      <Modal onRequestClose={rejectionDismissal.requestClose} dismissDisabled={rejectingBusy} title={`Reject invoice #${rejectingInv.num}`} width={460}>
                        <div id={`${rejectFieldId}-help`} style={{ fontSize: 13, color: T.muted, marginBottom: 12, lineHeight: 1.55 }}>
                          The contractor sees this reason and can correct and resubmit the invoice. The work order remains in review until every invoice is approved or entered in QuickBooks.
                        </div>
                        <label htmlFor={rejectFieldId} style={{ fontSize: 11, fontWeight: 700, color: T.subtle, textTransform: "uppercase", letterSpacing: 0.6, display: "block", marginBottom: 6 }}>Rejection reason</label>
                        <TA id={rejectFieldId} required disabled={rejectingBusy} aria-describedby={`${rejectFieldId}-help`} rows={3} value={rejectReason} onChange={event => setRejectReason(event.target.value)} placeholder="e.g. Missing parts receipt, labor hours unclear…" />
                        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
                          <button onClick={() => rejectionDismissal.requestClose("cancel_button")} disabled={rejectingBusy} className="btn-soft">Cancel</button>
                          <button
                            onClick={async () => {
                              if (rejectingBusy) return;
                              setBusyInvId(rejectingInv.id);
                              try {
                                const ok = await doRejectInvoice(rejectingInv, rejectReason);
                                if (ok) { setRejectingInv(null); setRejectReason(""); }
                              } finally {
                                setBusyInvId(null);
                              }
                            }}
                            disabled={rejectingBusy || !rejectReason.trim()}
                            style={{ padding: "10px 18px", borderRadius: 10, background: T.danger, color: "#fff", border: "none", cursor: rejectReason.trim() ? "pointer" : "default", fontWeight: 600, fontSize: 12, fontFamily: "inherit", opacity: rejectReason.trim() ? 1 : 0.5 }}
                          >{rejectingBusy ? "Rejecting…" : "Reject"}</button>
                        </div>
                      </Modal>
                    )}

                    {retractingInvId && (() => {
                      const inv = woAllInvoices.find((item: any) => item.id === retractingInvId);
                      if (!inv) return null;
                      const isBusy = busyInvId === inv.id;
                      return (
                        <Modal onClose={() => { if (!isBusy) setRetractingInvId(null); }} dismissDisabled={isBusy} title={`Undo rejection for #${inv.num}`} width={460}>
                          <div style={{ fontSize: 13, color: T.muted, marginBottom: 20, lineHeight: 1.55 }}>
                            Withdraw the rejection and approve this invoice? This succeeds only if the contractor has not resubmitted it, and the correction will be recorded in the activity log.
                          </div>
                          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                            <button type="button" onClick={() => setRetractingInvId(null)} disabled={isBusy} className="btn-soft">Cancel</button>
                            <button
                              type="button"
                              onClick={async () => {
                                setBusyInvId(inv.id);
                                try {
                                  const ok = await doRetractInvoiceRejection(inv);
                                  if (ok) setRetractingInvId(null);
                                } finally {
                                  setBusyInvId(null);
                                }
                              }}
                              disabled={isBusy}
                              className="btn-primary"
                              style={{ display: "flex", alignItems: "center", gap: 6, opacity: isBusy ? 0.7 : 1 }}
                            >{isBusy ? <><BtnSpinner />Approving...</> : "Undo and approve"}</button>
                          </div>
                        </Modal>
                      );
                    })()}

                    {/* Per-row soft delete. Contractors reach this only for
                        their own draft/rejected invoice; the RPC rechecks it. */}
                    {!contractorHistoryReadOnly && deletingInvId && (() => {
                      const inv = woAllInvoices.find((i: any) => i.id === deletingInvId);
                      if (!inv) return null;
                      const isBusy = busyInvId === inv.id || isLoading("deleteInvoice_" + inv.id);
                      return (
                        <Modal onClose={() => { if (!isBusy) setDeletingInvId(null); }} dismissDisabled={isBusy} title="Delete invoice" width={420}>
                          <div style={{ fontSize: 13, color: T.muted, marginBottom: 20, lineHeight: 1.55 }}>
                            Delete invoice <span className="mono" style={{ color: T.ink, fontWeight: 600 }}>#{inv.num}</span>? This cannot be undone from the portal.
                          </div>
                          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                            <button onClick={() => setDeletingInvId(null)} disabled={isBusy} className="btn-soft">Cancel</button>
                            <button
                              onClick={async () => {
                                setBusyInvId(inv.id);
                                try {
                                  await doDeleteInvoice(inv);
                                  setDeletingInvId(null);
                                } finally {
                                  setBusyInvId(null);
                                }
                              }}
                              disabled={isBusy}
                              style={{ padding: "10px 18px", borderRadius: 10, background: T.danger, color: "#fff", border: "none", cursor: isBusy ? "default" : "pointer", fontWeight: 600, fontSize: 12, fontFamily: "inherit", opacity: isBusy ? 0.7 : 1, display: "flex", alignItems: "center", gap: 6 }}
                            >{isBusy ? <><BtnSpinner />Deleting...</> : "Delete"}</button>
                          </div>
                        </Modal>
                      );
                    })()}

                    {!focused && administrativeRecords}
                    {!contractorHistoryReadOnly && woData.status !== "closed" && <WorkOrderTechnicianPicker
                      key={`${woData.id}:${woData.contractor || ""}`}
                      workOrder={woData} actor={currentUser} isManager={isManager}
                      doAssignPortalTechnician={doAssignPortalTechnician} doSetTechnician={doSetTechnician} />}

                    <DetailDisclosure focused={focused} title="Completion record and visit corrections" id="work-order-visits">
                    {/* Completion Record — the self-contained closure file. Shown
                        on completed/closed jobs; identical from the board and History
                        (same detail component). */}
                    {(["completed", "pending_invoice", "pending_approval", "closed"].includes(woData.status) || woData.assetModel || woData.resolutionCode) && (() => {
                      const closedBy = resolveWorkOrderClosedBy(allVisibleActivities);
                      const rec = [
                        { l: "Equipment make", v: woData.assetMake || "—" },
                        { l: "Asset model", v: woData.assetModel || "—" },
                        { l: "Serial number", v: woData.assetSerial || "—" },
                        { l: "Resolution code (DSP closure)", v: woData.resolutionCode || "—" },
                        { l: "Technician on Job", v: woData.technicianOnJob || "—" },
                        { l: "Checked in", v: woData.startTime || "—" },
                        { l: "Clocked out", v: woData.endTime || "—" },
                      ];
                      return (
                        <div className="card" style={{ padding: 18, marginBottom: 16 }}>
                          <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 14 }}>Completion Record</div>
                          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                            {rec.map((d, i) => (
                              <div key={i}>
                                <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, color: T.subtle, marginBottom: 3 }}>{d.l}</div>
                                <div style={{ fontSize: 13, fontWeight: 500, color: d.v === "—" ? T.subtle : T.ink }}>{d.v}</div>
                              </div>
                            ))}
                          </div>
                          {woData.resolutionNotes && (
                            <div style={{ marginTop: 14 }}>
                              <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, color: T.subtle, marginBottom: 3 }}>Closing notes</div>
                              <div style={{ fontSize: 13, color: T.inkSoft, lineHeight: 1.5 }}>{woData.resolutionNotes}</div>
                            </div>
                          )}
                          {woData.status === "closed" && (
                            <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${T.borderSoft}`, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, fontSize: 12 }}>
                              <span style={{ color: T.muted }}>Closed {woData.closedAt ? new Date(woData.closedAt).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—"}</span>
                              {closedBy && <span style={{ color: T.muted }}>by <span style={{ color: T.ink, fontWeight: 600 }}>{closedBy}</span></span>}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {!isVaCoordinator && <VisitTimeline
                      workOrder={woData}
                      visits={woData.visits || []}
                      totalCount={woData.visitPage?.totalCount}
                      hasMore={woData.visitPage?.hasMore}
                      onLoadMore={onLoadMoreVisits}
                      loadingMore={loadingMoreVisits}
                      currentUser={currentUser}
                      fire={fire}
                    />}

                    </DetailDisclosure>
                    <WorkOrderAttachments canViewDocuments={isManager || canInvoice}
                      focusRequested={props.attachmentTarget === woData.id && selectedWO === woData.id}
                      onFocused={props.onAttachmentsFocused}>
                    {isVaCoordinator && <VaCoordinatorReadFeedback state={props.vaPhotosReadState} subject="authorized photos" />}
                    {(!isVaCoordinator || canDisplayVaReadContent(props.vaPhotosReadState)) && <PhotoGallery
                      woId={woData.id}
                      photos={woData.photos || []}
                      totalCount={woData.photoPage?.totalCount}
                      hasMore={woData.photoPage?.hasMore}
                      onLoadMore={onLoadMorePhotos}
                      loadingMore={loadingMorePhotos}
                      imageErrors={imageErrors}
                      setImageErrors={setImageErrors}
                      setLightbox={setLightbox}
                      doAddPhotos={doAddPhotos}
                      doRemovePhoto={doRemovePhoto}
                      uploadItems={photoUploadItems}
                      retryUploads={retryPhotoUploads}
                      cancelUploads={cancelPhotoUploads}
                      deleteError={photoDeleteError}
                      retryDeletion={retryPhotoDeletion}
                      fire={fire}
                      loadingStates={loadingStates}
                      loadAllPhotoPaths={isVaCoordinator ? async () => vaAttachmentPaths : undefined}
                      readOnly={contractorHistoryReadOnly}
                    />}

                    </WorkOrderAttachments>
                    <section id="work-order-activity" tabIndex={-1} aria-label="Work order activity history" className="min-w-0 scroll-mt-4">
                    <WorkOrderActivityPanels
                      key={woData.id}
                      activities={allVisibleActivities}
                      totalCount={woData.activityPage?.totalCount}
                      pendingSevenElevenCount={woData.pendingSevenElevenSyncCount}
                      hasMore={woData.activityPage?.hasMore}
                      loadingMore={loadingMoreActivities}
                      onLoadMore={() => onLoadMoreActivities?.()}
                      fieldNoteText={noteText}
                      setFieldNoteText={setNoteText}
                      doPostNote={doPostNote}
                      onCopyWorkOrder={copyWorkOrderNumber}
                      sevenElevenWorkOrderId={sevenElevenWorkOrderId}
                      aiNote={aiNote}
                      setAiNote={setAiNote}
                      aiEnhancing={aiEnhancing}
                      doAiEnhance={doAiEnhance}
                      workOrderId={woData.id}
                      isManager={isManager}
                      currentUser={currentUser}
                      activityMenuId={activityMenuId}
                      setActivityMenuId={setActivityMenuId}
                      setPendingDelete={setPendingDelete}
                      setModal={setModal}
                      isLoading={isLoading}
                      doMarkSevenElevenSynced={doMarkSevenElevenSynced}
                      doMarkContractorAttention={doMarkContractorAttention}
                      doAcknowledgeContractorAttention={doAcknowledgeContractorAttention}
                      isVaCoordinator={isVaCoordinator}
                      onMarkVaNoteCopiedToSevenEleven={onMarkVaNoteCopiedToSevenEleven}
                      onPostVaSevenElevenUpdate={onPostVaSevenElevenUpdate}
                      vaSevenElevenUpdatePosting={vaSevenElevenUpdatePosting}
                      vaNotesReadState={props.vaNotesReadState}
                      readOnly={contractorHistoryReadOnly}
                    />
                    </section>
                    {focused && <>
                      {!isVaCoordinator && billingDocuments}
                      <DetailDisclosure focused title="More job information">
                        {jobInformation}{!isVaCoordinator && <>{secondaryAlerts}{administrativeRecords}</>}
                      </DetailDisclosure>
                    </>}
                  </div>

                  {/* Secondary information remains available in both layouts. */}
                  {!isVaCoordinator && <DetailDisclosure focused={focused} title="SLA, contacts, progress and parts" id="work-order-progress">
                  <div className="min-w-0">
                    {sla2 ? (
                      <div className="card" style={{ padding: 18, marginBottom: 14 }}>
                        <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 10 }}>SLA countdown</div>
                        <div className="display" style={{ fontSize: 28, color: sla2.headlineRemainingHours <= 0 ? T.danger : sla2.headlineRemainingHours < 2 ? T.danger : sla2.headlineRemainingHours < 4 ? T.warn : T.ink, lineHeight: 1 }}>
                          {sla2.headlineRemainingHours > 0
                            ? formatHourMinuteDuration(sla2.headlineRemainingHours)
                            : `-${Math.floor(-sla2.headlineRemainingHours)}h`}
                        </div>
                        <div style={{ fontSize: 11, color: T.muted, marginTop: 4 }}>
                          {sla2.headline === "response" ? "to Response Breach" : "to Resolution Breach"} · {PRIORITY[woData.priority]?.label || woData.priority}
                        </div>
                        <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${T.borderSoft}`, display: "grid", gap: 6, fontSize: 11 }}>
                          <div style={{ display: "flex", justifyContent: "space-between" }}>
                            <span style={{ color: T.muted }}>Response</span>
                            <span style={{ color: sla2.responseBreached || sla2.responseWasLate ? T.danger : sla2.responseMet ? T.success : T.ink, fontWeight: 600, textAlign: "right" }}>
                              {sla2.responseMet
                                ? `Met ${sla2.responseMetAt?.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}${sla2.responseWasLate ? " · LATE" : ""}`
                                : `${sla2.responseBreachAt.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}${sla2.responseBreached ? " · BREACHED" : ""}`}
                            </span>
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between" }}>
                            <span style={{ color: T.muted }}>Resolution</span>
                            <span style={{ color: sla2.resolutionBreached ? T.danger : T.ink, fontWeight: 600 }}>
                              {sla2.resolutionBreachAt.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                              {sla2.resolutionBreached ? " · BREACHED" : ""}
                            </span>
                          </div>
                          {woData.slaStartedAt && (
                            <div style={{ fontSize: 10, color: T.subtle, marginTop: 2 }}>
                              Clock started {new Date(woData.slaStartedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : slaR && (
                      <div className="card" style={{ padding: 18, marginBottom: 14 }}>
                        <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 10 }}>SLA countdown</div>
                        <div className="display" style={{ fontSize: 28, color: slaR.remainingHours < 2 ? T.danger : slaR.percent > 50 ? T.warn : T.ink, lineHeight: 1 }}>{slaR.remainingHours > 0 ? formatHourMinuteDuration(slaR.remainingHours) : `-${Math.floor(-slaR.remainingHours)}h`}</div>
                        <div style={{ fontSize: 11, color: T.muted, marginTop: 4 }}>{PRIORITY[woData.priority]?.label || woData.priority || "Priority not set"} · {woData.responseBreachAt || woData.resolutionBreachAt ? "Stored SLA deadline" : `${slaR.slaHours}h legacy compatibility SLA`}</div>
                        {slaR.percent !== null && <div className="sla-bar" style={{ marginTop: 10 }}>
                          <div className="sla-fill" style={{ width: `${slaR.percent}%`, background: slaR.percent > 90 ? T.danger : slaR.percent > 75 ? T.accent : slaR.percent > 50 ? T.warn : T.success }} />
                        </div>}
                      </div>
                    )}
                    {woData.contractor && (
                      <div className="card" style={{ padding: 18, marginBottom: 14 }}>
                        <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 10 }}>Contractor</div>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <Avatar initials={contractorCard?.initials} color={contractorCard?.color} size={38} />
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 700 }}>{contractorCard?.name}</div>
                            <div style={{ fontSize: 11, color: T.muted }}>{contractorCard?.company}</div>
                            {contractorCard?.phone && <div className="mono" style={{ fontSize: 11, color: T.subtle, marginTop: 3 }}>{contractorCard?.phone}</div>}
                          </div>
                        </div>
                      </div>
                    )}
                    {woData.eta && (
                      <div className="card" style={{ padding: 18, marginBottom: 14, background: T.warnSoft, borderColor: `${T.warn}33` }}>
                        <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.warn, marginBottom: 6 }}>ETA</div>
                        <div style={{ fontSize: 15, fontWeight: 700, color: "#73560C" }}>{formatEta(woData.eta, woData)}</div>
                        <div style={{ fontSize: 10, color: T.warn, marginTop: 4 }}>Auto-notify if not checked in</div>
                      </div>
                    )}
                    <div className="card" role="list" aria-label="Work order progress" style={{ padding: 18, marginBottom: 14 }}>
                      <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 14 }}>Progress</div>
                      {getWorkOrderProgressSteps(woData, allVisibleActivities).map((s, i, a) => (
                        <div key={i} role="listitem" aria-label={`${s.label}: ${s.done ? "complete" : "not recorded"}`} style={{ display: "flex", gap: 12, position: "relative" }}>
                          {i < a.length - 1 && <div style={{ position: "absolute", left: 9, top: 20, width: 2, height: 20, background: s.done && a[i + 1]?.done ? T.success : T.borderSoft }} />}
                          <div style={{ width: 20, height: 20, borderRadius: "50%", border: s.done ? "none" : `2px solid ${T.border}`, background: s.done ? T.success : T.surface, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                            {s.done && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3"><path d="M20 6L9 17l-5-5" /></svg>}
                          </div>
                          <div style={{ paddingBottom: 18 }}>
                            <div style={{ fontSize: 12, fontWeight: s.done ? 600 : 400, color: s.done ? T.ink : T.subtle }}>{s.label}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                    {/* Parts tracking panel — structured wo_parts list. Visible to
                        staff and to the assigned contractor. Both can edit
                        status / tracking / return date inline. Legacy yellow
                        card is the fallback when there are no rows yet (old
                        WOs that only have part_needed/part_eta scalars). */}
                    {isManager && onConvertQuote && (
                      <QuoteCalculator
                        workOrder={woData}
                        userId={currentUser?.id}
                        contractorInvoices={invoices}
                        billingInvoices={billingInvoices}
                        fmt={fmt}
                        fire={fire}
                        onConvert={onConvertQuote}
                      />
                    )}
                    {myParts.length > 0 ? (
                      <PartsPanel
                        woId={woData.id}
                        parts={myParts}
                        isManager={isManager}
                        doAddPart={doAddPart}
                        doUpdatePart={doUpdatePart}
                        doDeletePart={doDeletePart}
                        doRequestP1PartOrder={doRequestP1PartOrder}
                        doSetP1PartOrderStatus={doSetP1PartOrderStatus}
                        isPartBilled={isPartBilled}
                        billingHintState={invoicePartHints.isError ? "unavailable" : invoicePartHints.data ? "ready" : "loading"}
                        loadingStates={loadingStates}
                        T={T}
                        readOnly={contractorHistoryReadOnly}
                      />
                    ) : woData.partNeeded ? (
                      <div className="card" style={{ padding: 18, background: T.warnSoft, borderColor: `${T.warn}33` }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                          <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.warn }}>{woData.status === "capital" ? "Equipment" : "Part"} on order</div>
                          {!contractorHistoryReadOnly && doAddPart && (
                            <button
                              type="button"
                              onClick={() => doAddPart(woData.id, { description: woData.partNeeded || "New part", status: "ordered" })}
                              className="btn-soft"
                              style={{ padding: "4px 10px", fontSize: 11 }}
                            >+ Add to list</button>
                          )}
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: "#73560C" }}>{woData.partNeeded}</div>
                        {woData.partEta && <div style={{ fontSize: 11, color: T.warn, marginTop: 4 }}>Expected return: {woData.partEta}</div>}
                      </div>
                    ) : (
                      !contractorHistoryReadOnly && doAddPart && (woData.status === "parts" || woData.status === "wip" || isManager) && (
                        <button
                          type="button"
                          onClick={() => doAddPart(woData.id, { description: "New part", status: "ordered" })}
                          className="btn-soft"
                          style={{ padding: "8px 14px", fontSize: 12 }}
                        >+ Add part</button>
                      )
                    )}
                  </div>
                  </DetailDisclosure>}
                </div>
                {focused && isManager && !invoiceController && (canFlagWorkOrderCapital(woData) || capitalStageActive) && (
                  <section aria-label="Capital actions" className="mt-4 rounded-xl border border-p1-border bg-p1-surface p-4">
                    <h2 className="mb-3 text-base font-semibold text-p1-ink">Capital actions</h2>
                    <div className="flex flex-wrap gap-2">{capitalActions}</div>
                  </section>
                )}
              </div>
            );
          })()}

          {returnToFieldOpen && woData && (
            <Modal
              onRequestClose={returnToFieldDismissal.requestClose}
              dismissDisabled={isLoading("returnToField_" + woData.id)}
              closeOnBackdrop={!isLoading("returnToField_" + woData.id)}
              title="Return to field work"
              width={500}
            >
              <div style={{ fontSize: 13, color: T.muted, marginBottom: 16, lineHeight: 1.55 }}>
                Start a new field-work cycle for <span className="mono" style={{ color: T.accent, fontWeight: 600 }}>{woData.id}</span>. The contractor must use Resume work to begin the next visit.
              </div>
              <Field label="Reason for another visit *" required error={returnToFieldError}>
                <TA
                  rows={3}
                  maxLength={COMPLETED_RETURN_REASON_MAX_LENGTH}
                  value={returnToFieldReason}
                  onChange={(event: any) => {
                    setReturnToFieldReason(event.target.value);
                    setReturnToFieldError("");
                  }}
                  disabled={isLoading("returnToField_" + woData.id)}
                  placeholder="Explain what field work still needs to be completed..."
                  aria-invalid={Boolean(returnToFieldError)}
                />
              </Field>
              <div style={{ marginTop: -8, marginBottom: 14, textAlign: "right", fontSize: 10, color: T.subtle }}>
                {returnToFieldReason.length}/{COMPLETED_RETURN_REASON_MAX_LENGTH}
              </div>
              <div role="note" style={{ padding: "11px 12px", borderRadius: 10, background: T.warnSoft, color: "#73560C", fontSize: 11, lineHeight: 1.5, marginBottom: 14 }}>
                Existing invoices, contractor and technician assignments, prior visits, photos, and history will not be changed. This action sends no dispatch notification.
              </div>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => returnToFieldDismissal.requestClose("cancel_button")}
                  disabled={isLoading("returnToField_" + woData.id)}
                  className="btn-soft"
                >Cancel</button>
                <button
                  type="button"
                  onClick={async () => {
                    const reasonError = validateCompletedReturnReason(returnToFieldReason);
                    if (reasonError) {
                      setReturnToFieldError(reasonError);
                      return;
                    }
                    const returned = await doReturnCompletedToField(
                      woData.id,
                      returnToFieldReason.trim(),
                      setReturnToFieldError,
                    );
                    if (returned) {
                      setReturnToFieldOpen(false);
                      setReturnToFieldReason("");
                      setReturnToFieldError("");
                    }
                  }}
                  disabled={isLoading("returnToField_" + woData.id)}
                  className="btn-primary"
                  style={loadingStyle("returnToField_" + woData.id)}
                >
                  {isLoading("returnToField_" + woData.id)
                    ? <><BtnSpinner />Returning...</>
                    : "Return to field work"}
                </button>
              </div>
            </Modal>
          )}

          {!contractorHistoryReadOnly && modal === "workReport" && woData && (
            <WorkReportForm
              woId={woData.id}
              woStore={woData.store}
              technicianOnJob={woData.technicianOnJob}
              currentUser={currentUser}
              isManager={isManager}
              contractorId={woData.contractor}
              onClose={() => setModal(null)}
              onSuccess={() => {
                setModal(null);
                fire("Work report submitted");
              }}
            />
          )}

      {rejectionDismissal.dialog}
      {returnToFieldDismissal.dialog}
    </>
  );
}

// ── PartsPanel ─────────────────────────────────────────────────────────────
// Visible to staff and to the assigned contractor. Inline status pill toggle,
// editable tracking # and expected return date. "Billed" hint is a UI signal
// only (description loose-match to invoice lines) — not authoritative.
const PART_STATUS_META: Record<string, { label: string; bg: string; fg: string }> = {
  ordered:     { label: "Ordered",     bg: "#FEF3C7", fg: "#92400E" },
  backordered: { label: "Backordered", bg: "#FECACA", fg: "#7F1D1D" },
  shipped:     { label: "Shipped",     bg: "#DBEAFE", fg: "#1E3A8A" },
  received:    { label: "Received",    bg: "#D1FAE5", fg: "#065F46" },
};

const P1_ORDER_STATUS_META: Record<string, { label: string; bg: string; fg: string }> = {
  requested: { label: "P1 to order", bg: "#F3E8FF", fg: "#6B21A8" },
  ordered: { label: "P1 ordered", bg: "#DBEAFE", fg: "#1E40AF" },
  received: { label: "P1 received", bg: "#D1FAE5", fg: "#065F46" },
  cancelled: { label: "P1 request cancelled", bg: "#F3F4F6", fg: "#4B5563" },
};

function PartsPanel({ woId, parts, isManager, doAddPart, doUpdatePart, doDeletePart, doRequestP1PartOrder, doSetP1PartOrderStatus, isPartBilled, billingHintState, loadingStates, T, readOnly = false }: any) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<any>({});
  const [originalDraft, setOriginalDraft] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const editBusy = Boolean(editingId && loadingStates["updatePart_" + editingId]);
  const editDismissal = useUnsavedChangesGuard({ dirty: JSON.stringify(draft) !== originalDraft,
    busy: editBusy, enabled: Boolean(editingId) && !readOnly,
    onClose: () => { setEditingId(null); setDraft({}); setEditError(null); } });
  const costFieldId = useId();
  const [p1CostDrafts, setP1CostDrafts] = useState<Record<string, string>>({});
  const [p1CostErrors, setP1CostErrors] = useState<Record<string, string>>({});
  const startEdit = (p: any) => {
    if (readOnly) return;
    setEditingId(p.id);
    setEditError(null);
    const initial = {
      description: p.description,
      partNumber: p.partNumber || "",
      qty: p.qty || 1,
      trackingNumber: p.trackingNumber || "",
      expectedReturnDate: p.expectedReturnDate || "",
    };
    setOriginalDraft(JSON.stringify(initial));
    setDraft(initial);
  };
  const saveEdit = async (p: any) => {
    if (readOnly) return;
    setEditError(null);
    try {
      const saved = await doUpdatePart(p.id, woId, {
        description: draft.description,
        partNumber: draft.partNumber,
        qty: Number(draft.qty) || 1,
        trackingNumber: draft.trackingNumber,
        expectedReturnDate: draft.expectedReturnDate || null,
      });
      if (saved === false) { setEditError("Part changes were not saved. Review the error and try again."); return; }
      setEditingId(null);
    } catch (cause) { setEditError(safeErrorMessage(cause)); }
  };
  const receivedCount = parts.filter((p: any) => p.status === "received").length;
  const p1CostValue = (part: any) => p1CostDrafts[part.id]
    ?? (part.p1UnitCost == null ? "" : String(part.p1UnitCost));
  const updateP1Purchase = async (part: any, status: string) => {
    const rawCost = p1CostValue(part).trim();
    const parsedCost = rawCost === "" ? null : Number(rawCost);
    if (
      (status === "ordered" || status === "received")
      && (parsedCost == null || !Number.isFinite(parsedCost) || parsedCost <= 0)
    ) {
      setP1CostErrors(current => ({
        ...current,
        [part.id]: "Enter a P1 unit cost greater than zero before advancing this part.",
      }));
      return;
    }
    if (parsedCost != null && (!Number.isFinite(parsedCost) || parsedCost < 0)) {
      setP1CostErrors(current => ({
        ...current,
        [part.id]: "P1 unit cost must be zero or greater.",
      }));
      return;
    }
    setP1CostErrors(current => ({ ...current, [part.id]: "" }));
    const saved = await doSetP1PartOrderStatus?.(part.id, status, parsedCost);
    if (saved) {
      setP1CostDrafts(current => ({
        ...current,
        [part.id]: parsedCost == null ? "" : String(parsedCost),
      }));
    }
  };
  return (
    <div className="card" style={{ padding: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle }}>Parts</div>
          <div style={{ fontSize: 11, color: T.muted }}>{receivedCount} of {parts.length} received</div>
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={() => doAddPart(woId, { description: "New part", status: "ordered" })}
            disabled={!!loadingStates["addPart_" + woId]}
            className="btn-soft"
            style={{ padding: "5px 12px", fontSize: 11 }}
          >+ Add part</button>
        )}
      </div>
      {billingHintState !== "ready" && <div role="status" style={{ color: T.muted, fontSize: 11, marginBottom: 10 }}>
        {billingHintState === "unavailable" ? "Invoice billing hints are unavailable. Check the invoice before billing a part." : "Checking invoice billing hints…"}
      </div>}
      <div style={{ display: "grid", gap: 10 }}>
        {parts.map((p: any) => {
          const meta = PART_STATUS_META[p.status] || PART_STATUS_META.ordered;
          const isEditing = editingId === p.id;
          const billed = isPartBilled ? isPartBilled(p.id) : false;
          const updating = !!loadingStates["updatePart_" + p.id];
          const p1Updating = !!loadingStates["p1Part_" + p.id];
          const isP1Order = p.orderingResponsibility === "p1";
          const p1Meta = isP1Order
            ? P1_ORDER_STATUS_META[p.p1OrderStatus] || P1_ORDER_STATUS_META.requested
            : null;
          return (
            <div key={p.id} style={{ padding: 12, background: T.surfaceSoft, borderRadius: 10, border: `1px solid ${T.borderSoft}` }}>
              {isEditing && !readOnly ? (
                <div style={{ display: "grid", gap: 8 }}>
                  <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1.4fr 110px 70px", gap: 8 }}>
                    <Field label="Description"><Input disabled={updating} value={draft.description} onChange={(e: any) => setDraft((d: any) => ({ ...d, description: e.target.value }))} /></Field>
                    <Field label="Part #"><Input disabled={updating} value={draft.partNumber} onChange={(e: any) => setDraft((d: any) => ({ ...d, partNumber: e.target.value }))} /></Field>
                    <Field label="Qty"><Input disabled={updating} type="number" min="1" step="1" value={draft.qty} onChange={(e: any) => setDraft((d: any) => ({ ...d, qty: e.target.value }))} /></Field>
                  </div>
                  <div className="modal-form-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <Field label="Tracking #"><Input disabled={updating} value={draft.trackingNumber} onChange={(e: any) => setDraft((d: any) => ({ ...d, trackingNumber: e.target.value }))} placeholder="e.g. 1Z..." /></Field>
                    <Field label="Expected return"><Input disabled={updating} type="date" value={draft.expectedReturnDate} onChange={(e: any) => setDraft((d: any) => ({ ...d, expectedReturnDate: e.target.value }))} /></Field>
                  </div>
                  {editError && <div role="alert" style={{ color: T.danger, fontSize: 12 }}>{editError}</div>}
                  <div style={{ display: "flex", gap: 6, justifyContent: "flex-end", marginTop: 4 }}>
                    <button type="button" onClick={() => editDismissal.requestClose("cancel_button")} disabled={updating} className="btn-soft" style={{ padding: "5px 12px", fontSize: 11 }}>Cancel</button>
                    <button type="button" onClick={() => saveEdit(p)} disabled={updating} className="btn-accent" style={{ padding: "5px 12px", fontSize: 11 }}>{updating ? "Saving..." : "Save"}</button>
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: T.ink, marginBottom: 2 }}>
                        {p.description || "(no description)"}
                        {p.qty && p.qty !== 1 ? <span style={{ fontSize: 11, color: T.subtle, fontWeight: 400, marginLeft: 6 }}>× {p.qty}</span> : null}
                      </div>
                      {p.partNumber && <div className="mono" style={{ fontSize: 11, color: T.muted }}>{p.partNumber}</div>}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      {!isP1Order && <span style={{ fontSize: 10, fontWeight: 700, color: meta.fg, background: meta.bg, padding: "3px 9px", borderRadius: 10, letterSpacing: 0.4, textTransform: "uppercase" }}>{meta.label}</span>}
                      {p1Meta && <span style={{ fontSize: 10, fontWeight: 700, color: p1Meta.fg, background: p1Meta.bg, padding: "3px 9px", borderRadius: 10, letterSpacing: 0.4, textTransform: "uppercase" }}>{p1Meta.label}</span>}
                      {billed && <span style={{ fontSize: 9, fontWeight: 700, color: T.subtle, background: T.surface, padding: "3px 8px", borderRadius: 10, letterSpacing: 0.4, textTransform: "uppercase", border: `1px solid ${T.border}` }}>Billed</span>}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap", fontSize: 11, color: T.muted, marginTop: 4 }}>
                    {p.trackingNumber ? (
                      <span>Tracking <span className="mono" style={{ color: T.ink }}>{p.trackingNumber}</span></span>
                    ) : (
                      <span style={{ color: T.subtle, fontStyle: "italic" }}>No tracking #</span>
                    )}
                    {p.expectedReturnDate && <span>Expected return <span style={{ color: T.ink }}>{p.expectedReturnDate}</span></span>}
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, gap: 8, flexWrap: "wrap" }}>
                    {isP1Order ? (
                      isManager ? (
                        <div style={{ display: "grid", gap: 5, minWidth: 250 }}>
                          <div style={{ display: "grid", gridTemplateColumns: "minmax(105px, 1fr) minmax(105px, 1fr)", gap: 6 }}>
                            <label style={{ display: "grid", gap: 3, fontSize: 9, color: T.subtle, textTransform: "uppercase", letterSpacing: 0.5 }}>
                              P1 unit cost
                              <Input
                                type="number"
                                min="0"
                                step="0.01"
                                inputMode="decimal"
                                value={p1CostValue(p)}
                                disabled={p1Updating}
                                onChange={(event: any) => setP1CostDrafts(current => ({
                                  ...current,
                                  [p.id]: event.target.value,
                                }))}
                                aria-label={`P1 unit cost for ${p.description}`}
                                aria-invalid={Boolean(p1CostErrors[p.id])}
                                aria-describedby={p1CostErrors[p.id] ? `${costFieldId}-${p.id}-error` : undefined}
                                placeholder="$0.00"
                                style={{ padding: "5px 8px", fontSize: 11 }}
                              />
                            </label>
                            <label style={{ display: "grid", gap: 3, fontSize: 9, color: T.subtle, textTransform: "uppercase", letterSpacing: 0.5 }}>
                              P1 status
                              <Sel
                                value={p.p1OrderStatus || "requested"}
                                disabled={p1Updating}
                                onChange={(e: any) => void updateP1Purchase(p, e.target.value)}
                                aria-label={`P1 purchasing status for ${p.description}`}
                                style={{ padding: "5px 8px", fontSize: 11, borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface, color: T.ink }}
                              >
                                <option value="requested">Requested</option>
                                <option value="ordered">Ordered</option>
                                <option value="received">Received</option>
                                <option value="cancelled">Cancelled</option>
                              </Sel>
                            </label>
                          </div>
                          {p1CostValue(p) !== "" && p1CostValue(p) !== String(p.p1UnitCost ?? "") && (
                            <button
                              type="button"
                              className="btn-soft"
                              disabled={p1Updating}
                              onClick={() => void updateP1Purchase(p, p.p1OrderStatus || "requested")}
                              style={{ padding: "4px 8px", fontSize: 10, justifySelf: "start" }}
                            >Save P1 cost</button>
                          )}
                          {p1CostErrors[p.id] && (
                            <span id={`${costFieldId}-${p.id}-error`} role="alert" style={{ fontSize: 10, color: T.danger }}>{p1CostErrors[p.id]}</span>
                          )}
                        </div>
                      ) : (
                        <span style={{ fontSize: 10, color: T.muted }}>P1 purchasing owns this request</span>
                      )
                    ) : readOnly ? null : (
                      <Sel
                        value={p.status}
                        onChange={(e: any) => doUpdatePart(p.id, woId, { status: e.target.value })}
                        style={{ padding: "5px 10px", fontSize: 11, borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface, color: T.ink }}
                      >
                        <option value="ordered">Ordered</option>
                        <option value="backordered">Backordered</option>
                        <option value="shipped">Shipped</option>
                        <option value="received">Received</option>
                      </Sel>
                    )}
                    <div style={{ display: "flex", gap: 6 }}>
                      {!readOnly && !isP1Order && p.status !== "received" && doRequestP1PartOrder && (
                        <button
                          type="button"
                          onClick={() => doRequestP1PartOrder(p.id)}
                          disabled={p1Updating}
                          className="btn-soft"
                          style={{ padding: "5px 10px", fontSize: 11, color: T.violet, borderColor: `${T.violet}44` }}
                        >
                          {p1Updating ? "Requesting…" : "P1 to order"}
                        </button>
                      )}
                      {!readOnly && <button type="button" onClick={() => startEdit(p)} disabled={Boolean(editingId)} title={editingId ? "Finish or cancel the current part edit first." : undefined} className="btn-soft" style={{ padding: "5px 10px", fontSize: 11 }}>Edit</button>}
                      {!readOnly && isManager && doDeletePart && (
                        <button type="button" onClick={() => doDeletePart(p.id, woId)} className="btn-soft" style={{ padding: "5px 10px", fontSize: 11, color: T.danger }}>Remove</button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
      {editDismissal.dialog}
    </div>
  );
}
