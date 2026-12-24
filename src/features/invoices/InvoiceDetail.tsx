"use client";
// @ts-nocheck

import { Badge } from "../../components/ui/Badge";
import { Ico } from "../../components/ui/Ico";
import { BtnSpinner } from "../../components/ui/BtnSpinner";
import { CopyWorkOrderButton } from "../../components/ui/CopyWorkOrderButton";
import { Modal } from "../../components/ui/Modal";
import { T, INV_STATE, P1_BUSINESS } from "../../lib/constants";
import {
  canDeleteOwnContractorInvoice,
  canEditRejectedContractorInvoice,
} from "../../lib/invoicePermissions";
import {
  canHandoffQuickBooks,
  isInvoiceController,
} from "../../lib/staffPermissions";
import { canonicalSevenElevenWorkOrderId } from "../../lib/workOrderIdentity";
import { useId, useMemo, useRef, useState } from "react";
import { useUnsavedChangesGuard } from "../../lib/forms/useUnsavedChangesGuard";
import { useBillingInvoiceByIdQuery } from "../billing/queries";
import { useInvoiceLinePage } from "./invoiceLineQueries";
import InvoiceLinePagination from "./InvoiceLinePagination";
import FinancialNoticeStatus from "../financial-notifications/FinancialNoticeStatus";
import { prepareInvoicePaymentHold } from "../../lib/financialNotificationCommands";
import { safeFinancialNotificationCommandError } from "../../lib/financialNotificationCommandContracts";
import { useDirectorySelection } from "../directory/queries";
import { safeErrorMessage } from "../../lib/errors/normalizeUnknown";
import InvoiceApprovalPanel from "../invoice-approvals/InvoiceApprovalPanel";

export default function InvoiceDetail(props: any) {
  const { page, selectedInvoice, invoices, billingInvoices = [], workOrders, isManager, currentUser, setSelectedInvoice, onBack, backLabel = "Back to invoices", onOpenBillingInvoice, onEditRejected, doApproveInvoice, doDownloadInvoice, doDeleteInvoice, doRejectInvoice, doRetractInvoiceRejection, doCorrectInvoiceTotal, doPlaceInvoicePaymentHold, doReleaseInvoicePaymentHold, pdfBusy, fmt, loadingStates = {} } = props;
  const controller = isInvoiceController(currentUser);
  const canReview = isManager && !controller;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [confirmRetract, setConfirmRetract] = useState(false);
  const [approving, setApproving] = useState(false);
  const [retracting, setRetracting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [submittingReject, setSubmittingReject] = useState(false);
  const [correctingTotal, setCorrectingTotal] = useState(false);
  const [correctedTotal, setCorrectedTotal] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [submittingCorrection, setSubmittingCorrection] = useState(false);
  const [correctionOriginal, setCorrectionOriginal] = useState("");
  const fieldId = useId();
  const [paymentHoldAction, setPaymentHoldAction] = useState<"hold" | "release" | null>(null);
  const [paymentHoldReason, setPaymentHoldReason] = useState("");
  const [paymentHoldBusy, setPaymentHoldBusy] = useState(false);
  const [paymentHoldError, setPaymentHoldError] = useState<string | null>(null);
  const paymentHoldContext = useRef<Awaited<ReturnType<typeof prepareInvoicePaymentHold>> | null>(null);
  const paymentHoldLock = useRef(false);
  const currentInvoiceId = useRef(selectedInvoice);
  currentInvoiceId.current = selectedInvoice;
  const inv = useMemo(
    () => invoices.find(i => i.id === selectedInvoice),
    [invoices, selectedInvoice]
  );
  const linkedStaffInvoiceQuery = useBillingInvoiceByIdQuery(inv?.sourceStaffInvoiceId, isManager && Boolean(inv?.sourceStaffInvoiceId));
  const lineQuery = useInvoiceLinePage(inv || {}, page === "invoices" && Boolean(inv));
  const lines = inv?.projection === "summary" ? lineQuery.lines : inv?.lines || [];
  const contractorProfileQuery = useDirectorySelection("contact_detail", inv?.contractor || null);
  const contractorProfile = contractorProfileQuery.data
    || (currentUser?.role === "contractor"
      && inv?.contractor === (currentUser.contractorAccountId || currentUser.id) ? currentUser : null);
  const contractorName = contractorProfile?.company
    || contractorProfile?.name
    || "Contractor";
  const canCorrectTotal = isManager
    && inv?.state !== "paid"
    && (!controller || inv?.state === "approved");
  const canEditRejected = canEditRejectedContractorInvoice(
    inv,
    currentUser,
    isManager,
  );
  const canDeleteInvoice = canReview || canDeleteOwnContractorInvoice(
    inv,
    currentUser,
    isManager,
  );
  const canPlacePaymentHold = isManager
    && inv?.state === "approved"
    && !inv?.qboSyncedAt
    && !inv?.qboInvoiceId
    && !inv?.paymentHoldAt
    && Boolean(doPlaceInvoicePaymentHold);
  const canReleasePaymentHold = isManager
    && Boolean(inv?.paymentHoldAt)
    && canHandoffQuickBooks(currentUser)
    && Boolean(doReleaseInvoicePaymentHold);
  const wo = useMemo(
    () => inv ? workOrders.find(w => w.id === inv.wot) : null,
    [workOrders, inv]
  );
  const externalWorkOrderId = canonicalSevenElevenWorkOrderId({
    id: inv?.wot,
    duplicateRootWorkOrderId: inv?.externalWorkOrderId,
  });
  const portalReassignmentReference = externalWorkOrderId !== String(inv?.wot || "").trim()
    ? String(inv?.wot || "").trim()
    : null;
  const linkedStaffInvoices = useMemo(
    () => !isManager || !inv
      ? []
      : linkedStaffInvoiceQuery.data ? [linkedStaffInvoiceQuery.data]
        : billingInvoices.filter((billingInvoice: any) => (billingInvoice.sourceInvoiceIds || []).includes(inv.id)),
    [billingInvoices, inv, isManager, linkedStaffInvoiceQuery.data],
  );
  const openPaymentHold = async (action: "hold" | "release") => {
    if (!inv || paymentHoldLock.current) return;
    const invoiceId = String(inv.id);
    paymentHoldLock.current = true;
    setPaymentHoldBusy(true);
    setPaymentHoldError(null);
    try {
      const context = await prepareInvoicePaymentHold(invoiceId);
      if (currentInvoiceId.current !== invoiceId) return;
      paymentHoldContext.current = context;
      setPaymentHoldReason("");
      setPaymentHoldAction(action);
    } catch (error) { setPaymentHoldError(safeFinancialNotificationCommandError(error).message); }
    finally { paymentHoldLock.current = false; setPaymentHoldBusy(false); }
  };
  const rejectDismissal = useUnsavedChangesGuard({ dirty: rejectReason.length > 0, busy: submittingReject,
    enabled: page === "invoices" && Boolean(inv) && rejecting,
    onClose: () => { setRejecting(false); setRejectReason(""); } });
  const correctionDismissal = useUnsavedChangesGuard({
    dirty: correctedTotal !== correctionOriginal || correctionReason.length > 0,
    busy: submittingCorrection, enabled: page === "invoices" && Boolean(inv) && correctingTotal,
    onClose: () => { setCorrectingTotal(false); setCorrectionReason(""); } });
  const holdDismissal = useUnsavedChangesGuard({ dirty: paymentHoldReason.length > 0, busy: paymentHoldBusy,
    enabled: page === "invoices" && Boolean(inv) && Boolean(paymentHoldAction),
    onClose: () => { if (!paymentHoldLock.current) { setPaymentHoldAction(null); setPaymentHoldReason(""); } } });
  return (
    <>
          {page === "invoices" && selectedInvoice && (() => {
            if (!inv) return null;
            return (
              <div style={{ animation: "fadeUp 0.25s" }}>
                <div className="invoice-action-bar" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, maxWidth: 860 }}>
                  <button className="invoice-back-button" onClick={() => onBack ? onBack() : setSelectedInvoice(null)} style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: T.muted, background: "none", border: "none", cursor: "pointer", fontFamily: "inherit", padding: 0 }}><Ico d="M15 18l-6-6 6-6" size={14} /> {backLabel}</button>
                  <div className="invoice-action-buttons" style={{ display: "flex", gap: 8 }}>
                    <button onClick={() => doDownloadInvoice(inv)} disabled={pdfBusy} className="btn-soft" style={{ display: "flex", alignItems: "center", gap: 6, opacity: pdfBusy ? 0.6 : 1, cursor: pdfBusy ? "default" : "pointer" }}>
                      <Ico d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" size={13} color="currentColor" />
                      {pdfBusy ? "Preparing…" : "Download PDF"}
                    </button>
                    {canCorrectTotal && doCorrectInvoiceTotal && (
                      <button
                        type="button"
                        onClick={() => {
                          const original = Number(inv.total || 0).toFixed(2);
                          setCorrectionOriginal(original);
                          setCorrectedTotal(original);
                          setCorrectionReason("");
                          setCorrectingTotal(true);
                        }}
                        className="btn-soft"
                      >
                        Correct total
                      </button>
                    )}
                    {canPlacePaymentHold && (
                      <button
                        type="button"
                        onClick={() => { void openPaymentHold("hold"); }}
                        disabled={paymentHoldBusy}
                        className="btn-soft"
                        style={{ color: T.danger, borderColor: `${T.danger}44` }}
                      >
                        Hold / Do not pay
                      </button>
                    )}
                    {canReleasePaymentHold && (
                      <button
                        type="button"
                        onClick={() => { void openPaymentHold("release"); }}
                        disabled={paymentHoldBusy}
                        className="btn-primary"
                      >
                        Release payment hold
                      </button>
                    )}
                    {canEditRejected && onEditRejected && (
                      <button
                        type="button"
                        onClick={() => onEditRejected(inv)}
                        className="btn-accent"
                      >
                        Edit and resubmit
                      </button>
                    )}
                    {/* Multi-invoice: every action is per-invoice (inv.id).
                        Approving here updates ONE invoice; rejected siblings
                        remain unresolved until corrected or retracted. */}
                    {canReview && (inv.state === "submitted" || inv.state === "revised") && (
                      <>
                        <button
                          onClick={() => setConfirmApprove(true)}
                          disabled={loadingStates["approveInvoice_" + inv.id] || approving}
                          className="btn-primary"
                          style={{ display: "flex", alignItems: "center", gap: 6, opacity: loadingStates["approveInvoice_" + inv.id] || approving ? 0.7 : 1, cursor: loadingStates["approveInvoice_" + inv.id] || approving ? "default" : "pointer" }}
                        >
                          {loadingStates["approveInvoice_" + inv.id] || approving ? <><BtnSpinner />Approving...</> : "Approve"}
                        </button>
                        <button onClick={() => setRejecting(true)} className="btn-soft" style={{ color: T.danger, borderColor: `${T.danger}44` }}>Reject</button>
                      </>
                    )}
                    {canReview && inv.state === "rejected" && doRetractInvoiceRejection && (
                      <button
                        type="button"
                        onClick={() => setConfirmRetract(true)}
                        disabled={retracting}
                        className="btn-primary"
                        style={{ display: "flex", alignItems: "center", gap: 6, opacity: retracting ? 0.7 : 1 }}
                      >
                        {retracting ? <><BtnSpinner />Approving...</> : "Undo rejection and approve"}
                      </button>
                    )}
                    {/* The server allows contractor deletion only for an owned
                        draft or rejected invoice; staff retain their existing path. */}
                    {canDeleteInvoice && (
                      <button onClick={() => setConfirmDelete(true)} className="btn-soft" style={{ color: T.danger, borderColor: `${T.danger}44` }}>Delete</button>
                    )}
                  </div>
                </div>
                {isManager && <FinancialNoticeStatus key={inv.id} profile={currentUser} invoiceId={inv.id}
                  invoiceVersion={inv.invoiceVersion} reviewRevision={inv.reviewRevision} />}
                {isManager && ["approved", "paid"].includes(inv.state) && <InvoiceApprovalPanel profile={currentUser} invoices={[inv]} />}
                {paymentHoldError && !paymentHoldAction && <p role="alert">{paymentHoldError}</p>}
                {paymentHoldBusy && !paymentHoldAction && <p role="status">Checking the current payment hold…</p>}
                {paymentHoldAction && (
                  <Modal
                    onRequestClose={holdDismissal.requestClose}
                    dismissDisabled={paymentHoldBusy}
                    title={paymentHoldAction === "hold"
                      ? `Hold invoice #${inv.num}`
                      : `Release hold for #${inv.num}`}
                    width={480}
                  >
                    <div style={{ fontSize: 13, color: T.muted, marginBottom: 12, lineHeight: 1.55 }}>
                      {paymentHoldAction === "hold"
                        ? "This removes the contractor bill from the payables handoff queue. Any pending batch containing it will be cancelled automatically."
                        : "This returns the contractor bill to the payables handoff queue. Only an authorized payables handoff owner can release it."}
                    </div>
                    <label style={{ display: "block" }}>
                      <span style={{ display: "block", marginBottom: 6, fontSize: 10, fontWeight: 700, textTransform: "uppercase", color: T.subtle }}>
                        Required reason
                      </span>
                      <textarea
                        rows={3}
                        disabled={paymentHoldBusy}
                        aria-invalid={Boolean(paymentHoldError)}
                        aria-describedby={paymentHoldError ? `${fieldId}-hold-error` : undefined}
                        value={paymentHoldReason}
                        onChange={(event) => setPaymentHoldReason(event.target.value)}
                        placeholder={paymentHoldAction === "hold"
                          ? "Duplicate invoice, incorrect document, or needs review…"
                          : "Verified corrected invoice and cleared for payment…"}
                        autoFocus
                        maxLength={500}
                        style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontFamily: "inherit", fontSize: 13, resize: "vertical" }}
                      />
                    </label>
                    {paymentHoldError && <p id={`${fieldId}-hold-error`} role="alert">{paymentHoldError}</p>}
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
                      <button
                        type="button"
                        className="btn-soft"
                        disabled={paymentHoldBusy}
                        onClick={() => holdDismissal.requestClose("cancel_button")}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className={paymentHoldAction === "hold" ? "btn-soft" : "btn-primary"}
                        disabled={paymentHoldBusy || !paymentHoldReason.trim()}
                        onClick={async () => {
                          const context = paymentHoldContext.current;
                          if (paymentHoldLock.current) return;
                          if (!context || context.invoiceId !== inv.id) {
                            setPaymentHoldError("The invoice selection changed. Close this form and review the current invoice.");
                            return;
                          }
                          paymentHoldLock.current = true;
                          setPaymentHoldBusy(true);
                          try {
                            const ok = paymentHoldAction === "hold"
                              ? await doPlaceInvoicePaymentHold(inv, paymentHoldReason, context.expectedSourceEventId)
                              : await doReleaseInvoicePaymentHold(inv, paymentHoldReason, context.expectedSourceEventId);
                            if (ok) {
                              setPaymentHoldAction(null);
                              setPaymentHoldReason("");
                            }
                          } finally {
                            paymentHoldLock.current = false;
                            setPaymentHoldBusy(false);
                          }
                        }}
                        style={paymentHoldAction === "hold"
                          ? { color: T.danger, borderColor: `${T.danger}44`, display: "flex", alignItems: "center", gap: 6 }
                          : { display: "flex", alignItems: "center", gap: 6 }}
                      >
                        {paymentHoldBusy
                          ? <><BtnSpinner />Saving…</>
                          : paymentHoldAction === "hold" ? "Place hold" : "Release hold"}
                      </button>
                    </div>
                  </Modal>
                )}
                {confirmApprove && (
                  <Modal onClose={() => { if (!approving) setConfirmApprove(false); }} dismissDisabled={approving} title={`Approve invoice #${inv.num}`} width={440}>
                    <div style={{ fontSize: 13, color: T.muted, marginBottom: 20, lineHeight: 1.55 }}>
                      Approve invoice <span className="mono" style={{ color: T.ink, fontWeight: 600 }}>#{inv.num}</span>?
                      {inv.manualContractorBill ? " This is a staff-verified manual contractor bill, not a recorded prior portal assignment. Approval does not change the current contractor or work-order status." : inv.priorAssignmentId ? " This is a previous contractor bill. Approval does not change the current contractor or work-order status." : " This updates only this invoice. The work order advances only when all live invoices are approved or entered in QuickBooks."}
                    </div>
                    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                      <button onClick={() => setConfirmApprove(false)} disabled={approving} className="btn-soft">Cancel</button>
                      <button
                        onClick={async () => {
                          setApproving(true);
                          try {
                            await doApproveInvoice(inv.id);
                            setConfirmApprove(false);
                          } finally {
                            setApproving(false);
                          }
                        }}
                        disabled={approving || loadingStates["approveInvoice_" + inv.id]}
                        className="btn-primary"
                        style={{ padding: "10px 18px", opacity: approving || loadingStates["approveInvoice_" + inv.id] ? 0.7 : 1, cursor: approving || loadingStates["approveInvoice_" + inv.id] ? "default" : "pointer", display: "flex", alignItems: "center", gap: 6 }}
                      >{approving || loadingStates["approveInvoice_" + inv.id] ? <><BtnSpinner />Approving...</> : "Approve"}</button>
                    </div>
                  </Modal>
                )}
                {confirmRetract && (
                  <Modal onClose={() => { if (!retracting) setConfirmRetract(false); }} dismissDisabled={retracting} title={`Undo rejection for #${inv.num}`} width={460}>
                    <div style={{ fontSize: 13, color: T.muted, marginBottom: 20, lineHeight: 1.55 }}>
                      Withdraw the rejection and approve invoice <span className="mono" style={{ color: T.ink, fontWeight: 600 }}>#{inv.num}</span>? This is allowed only while the contractor has not resubmitted it. The correction is recorded in the activity log.
                    </div>
                    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                      <button type="button" onClick={() => setConfirmRetract(false)} disabled={retracting} className="btn-soft">Cancel</button>
                      <button
                        type="button"
                        onClick={async () => {
                          setRetracting(true);
                          try {
                            const ok = await doRetractInvoiceRejection(inv);
                            if (ok) setConfirmRetract(false);
                          } finally {
                            setRetracting(false);
                          }
                        }}
                        disabled={retracting}
                        className="btn-primary"
                        style={{ display: "flex", alignItems: "center", gap: 6, opacity: retracting ? 0.7 : 1 }}
                      >
                        {retracting ? <><BtnSpinner />Approving...</> : "Undo and approve"}
                      </button>
                    </div>
                  </Modal>
                )}
                {rejecting && (
                  <Modal onRequestClose={rejectDismissal.requestClose} dismissDisabled={submittingReject} title={`Reject invoice #${inv.num}`} width={460}>
                    <div style={{ fontSize: 13, color: T.muted, marginBottom: 12, lineHeight: 1.55 }}>
                      The contractor sees this reason and can correct and resubmit the invoice. The work order remains in review until every invoice is approved or entered in QuickBooks.
                    </div>
                    <label htmlFor={`${fieldId}-reject-reason`} style={{ fontSize: 11, fontWeight: 700, color: T.subtle, textTransform: "uppercase", letterSpacing: 0.6, display: "block", marginBottom: 6 }}>Rejection reason</label>
                    <textarea id={`${fieldId}-reject-reason`} required disabled={submittingReject} rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. Missing parts receipt, labor hours unclear…" style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: `1px solid ${T.border}`, fontSize: 13, fontFamily: "inherit", background: T.surface, color: T.ink, resize: "vertical", boxSizing: "border-box" }} />
                    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
                      <button disabled={submittingReject} onClick={() => rejectDismissal.requestClose("cancel_button")} className="btn-soft">Cancel</button>
                      <button
                        onClick={async () => {
                          setSubmittingReject(true);
                          const ok = await doRejectInvoice(inv, rejectReason);
                          setSubmittingReject(false);
                          if (ok) { setRejecting(false); setRejectReason(""); setSelectedInvoice(null); }
                        }}
                        disabled={!rejectReason.trim() || submittingReject}
                        style={{ padding: "10px 18px", borderRadius: 10, background: T.danger, color: "#fff", border: "none", cursor: rejectReason.trim() && !submittingReject ? "pointer" : "default", fontWeight: 600, fontSize: 12, fontFamily: "inherit", opacity: rejectReason.trim() && !submittingReject ? 1 : 0.5, display: "flex", alignItems: "center", gap: 6 }}
                      >{submittingReject ? <><BtnSpinner />Rejecting…</> : "Reject"}</button>
                    </div>
                  </Modal>
                )}
                {correctingTotal && (
                  <Modal
                    onRequestClose={correctionDismissal.requestClose}
                    dismissDisabled={submittingCorrection}
                    title={`Correct invoice #${inv.num} total`}
                    width={460}
                  >
                    <div style={{ fontSize: 13, color: T.muted, marginBottom: 14, lineHeight: 1.55 }}>
                      This updates the contractor-entered total only. The uploaded PDF and saved line items remain unchanged.
                    </div>
                    <label style={{ display: "block", marginBottom: 12 }}>
                      <span style={{ display: "block", marginBottom: 6, fontSize: 10, fontWeight: 700, textTransform: "uppercase", color: T.subtle }}>Corrected total</span>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={correctedTotal}
                        disabled={submittingCorrection}
                        onChange={(event) => setCorrectedTotal(event.target.value)}
                        inputMode="decimal"
                        autoFocus
                        style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontFamily: "inherit", fontSize: 14 }}
                      />
                    </label>
                    <label style={{ display: "block" }}>
                      <span style={{ display: "block", marginBottom: 6, fontSize: 10, fontWeight: 700, textTransform: "uppercase", color: T.subtle }}>Reason (optional)</span>
                      <textarea
                        rows={2}
                        value={correctionReason}
                        disabled={submittingCorrection}
                        onChange={(event) => setCorrectionReason(event.target.value)}
                        placeholder="Entered decimal did not match the uploaded PDF"
                        style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontFamily: "inherit", fontSize: 13, resize: "vertical" }}
                      />
                    </label>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
                      <button type="button" className="btn-soft" disabled={submittingCorrection} onClick={() => correctionDismissal.requestClose("cancel_button")}>Cancel</button>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={submittingCorrection || !(Number(correctedTotal) > 0)}
                        onClick={async () => {
                          setSubmittingCorrection(true);
                          try {
                            const ok = await doCorrectInvoiceTotal(
                              inv,
                              Number(correctedTotal),
                              correctionReason,
                            );
                            if (ok) {
                              setCorrectingTotal(false);
                              setCorrectionReason("");
                            }
                          } finally {
                            setSubmittingCorrection(false);
                          }
                        }}
                        style={{ display: "flex", alignItems: "center", gap: 6 }}
                      >
                        {submittingCorrection ? <><BtnSpinner />Saving...</> : "Save correction"}
                      </button>
                    </div>
                  </Modal>
                )}
                {confirmDelete && (
                  <Modal onClose={() => { if (!deleting) setConfirmDelete(false); }} dismissDisabled={deleting} title="Delete invoice" width={420}>
                    <div style={{ fontSize: 13, color: T.muted, marginBottom: 20, lineHeight: 1.55 }}>
                      Delete this invoice? This cannot be undone from the portal.
                    </div>
                    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                      <button disabled={deleting} onClick={() => setConfirmDelete(false)} className="btn-soft">Cancel</button>
                      <button
                        onClick={async () => {
                          setDeleting(true);
                          const ok = await doDeleteInvoice(inv);
                          setDeleting(false);
                          setConfirmDelete(false);
                          if (ok) setSelectedInvoice(null);
                        }}
                        disabled={deleting}
                        style={{ padding: "10px 18px", borderRadius: 10, background: T.danger, color: "#fff", border: "none", cursor: deleting ? "default" : "pointer", fontWeight: 600, fontSize: 12, fontFamily: "inherit", opacity: deleting ? 0.7 : 1, display: "flex", alignItems: "center", gap: 6 }}
                      >{deleting ? <><BtnSpinner />Deleting...</> : "Delete"}</button>
                    </div>
                  </Modal>
                )}
                {inv.paymentHoldAt && (
                  <div role="alert" style={{ maxWidth: 860, marginBottom: 14, padding: "13px 15px", borderRadius: 10, border: `1px solid ${T.danger}55`, background: T.dangerSoft, color: T.danger }}>
                    <div style={{ fontSize: 12, fontWeight: 800 }}>Payment hold — do not export or pay</div>
                    <div style={{ fontSize: 11, marginTop: 4, lineHeight: 1.5 }}>
                      {inv.paymentHoldReason || "A staff member placed this invoice on hold."}
                      {inv.paymentHoldAt ? ` · ${new Date(inv.paymentHoldAt).toLocaleString("en-US")}` : ""}
                    </div>
                  </div>
                )}
                <div className="card invoice-detail-container" style={{ padding: 0, overflow: "hidden", maxWidth: 860 }}>
                  {/* Invoice header */}
                  <div style={{ padding: "28px 32px", borderBottom: `1px solid ${T.borderSoft}` }}>
                    <div className="invoice-top-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 20, flexWrap: "wrap" }}>
                      <div className="invoice-top-header-left">
                        <div className="display invoice-title-text" style={{ fontSize: 36, color: T.ink, letterSpacing: -0.8, lineHeight: 1 }}>Invoice</div>
                        <div className="mono" style={{ fontSize: 16, color: T.accent, marginTop: 8, fontWeight: 600 }}>#{inv.num}</div>
                      </div>
                      <div className="invoice-top-header-right" style={{ textAlign: "right" }}>
                        <div style={{ fontSize: 9, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 2 }}>From</div>
                        <div className="display invoice-company-name" style={{ fontSize: 18, color: T.ink, lineHeight: 1 }}>{contractorName}</div>
                        {contractorProfileQuery.isFetching && !contractorProfile && <div style={{ fontSize: 10, color: T.muted }}>Loading contractor details…</div>}
                        {contractorProfileQuery.error && <div style={{ fontSize: 10, color: T.muted }}>{safeErrorMessage(contractorProfileQuery.error)} <button type="button" disabled={contractorProfileQuery.isFetching} onClick={() => void contractorProfileQuery.refetch()}>Retry details</button></div>}
                        {contractorProfile?.company && contractorProfile?.name && <div className="invoice-company-legal" style={{ fontSize: 10, color: T.subtle, marginTop: 2 }}>{contractorProfile.name}</div>}
                        {contractorProfile?.email && <div style={{ fontSize: 10, color: T.muted, marginTop: 4 }}>{contractorProfile.email}</div>}
                        {contractorProfile?.phone && <div style={{ fontSize: 10, color: T.muted }}>{contractorProfile.phone}</div>}
                      </div>
                    </div>
                  </div>

                  {/* Bill-to / Ship-to / Metadata */}
                  <div className="invoice-header-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 0, borderBottom: `1px solid ${T.borderSoft}` }}>
                    <div style={{ padding: "20px 32px", borderRight: `1px solid ${T.borderSoft}` }}>
                      <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 6 }}>Bill to</div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: T.ink }}>{P1_BUSINESS.dba}</div>
                      <div style={{ fontSize: 11, color: T.muted, lineHeight: 1.6, marginTop: 2 }}>{P1_BUSINESS.addr1}<br />{P1_BUSINESS.addr2}</div>
                    </div>
                    <div style={{ padding: "20px 32px", borderRight: `1px solid ${T.borderSoft}` }}>
                      <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 6 }}>Reference</div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: T.ink }}>Store #{inv.store}</div>
                      <div style={{ fontSize: 11, color: T.muted, lineHeight: 1.6, marginTop: 2 }}>{inv.storeAddr || wo?.addr || "—"}</div>
                    </div>
                    <div style={{ padding: "20px 32px" }}>
                      <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 6 }}>Invoice details</div>
                      <div className="invoice-meta-grid" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 12px", fontSize: 11 }}>
                        <span style={{ color: T.muted }}>Invoice date</span><span className="mono" style={{ color: T.ink }}>{inv.invoiceDate}</span>
                        <span style={{ color: T.muted }}>Service date</span><span className="mono" style={{ color: T.ink }}>{inv.serviceDate}</span>
                        <span style={{ color: T.muted }}>Terms</span><span style={{ color: T.ink }}>{inv.terms || "Net 30"}</span>
                        <span style={{ color: T.muted }}>Work order</span>
                        <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-start", gap: 2 }}>
                          <span className="mono" style={{ display: "inline-flex", alignItems: "center", gap: 5, color: T.accent }}>
                            {externalWorkOrderId}
                            {externalWorkOrderId && <CopyWorkOrderButton value={externalWorkOrderId} />}
                          </span>
                          {portalReassignmentReference && (
                            <span className="mono" style={{ color: T.subtle, fontSize: 9 }}>
                              P1 portal reassignment: {portalReassignmentReference}
                            </span>
                          )}
                        </span>
                        <span style={{ color: T.muted }}>CME</span><span className="mono" style={{ color: T.ink }}>{inv.cme || "—"}</span>
                        <span style={{ color: T.muted }}>Status</span><span><Badge conf={INV_STATE[inv.state]} small /></span>
                      </div>
                    </div>
                  </div>

                  {isManager && linkedStaffInvoices.length > 0 && (
                    <div style={{ padding: "16px 32px", borderBottom: `1px solid ${T.borderSoft}`, background: T.surfaceSoft }}>
                      <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", color: T.subtle, marginBottom: 8 }}>Used in P1 to 7-Eleven billing</div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {linkedStaffInvoices.map((billingInvoice: any) => (
                          <button key={billingInvoice.id} type="button" className="btn-soft" onClick={() => onOpenBillingInvoice?.(billingInvoice)} style={{ padding: "7px 11px", fontSize: 11 }}>
                            <span className="mono" style={{ color: T.accent, fontWeight: 700 }}>#{billingInvoice.num}</span>
                            <span style={{ marginLeft: 8 }}>{fmt(billingInvoice.total || 0)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Line items */}
                  <div>
                    {(inv.lineCount ?? lines.length) === 0 && inv.pdfStoragePath && (
                      <div style={{ padding: "18px 32px", background: T.surfaceSoft, borderBottom: `1px solid ${T.borderSoft}`, fontSize: 12, color: T.muted }}>
                        Line-item details are contained in the uploaded contractor invoice PDF.
                      </div>
                    )}
                    {inv.projection === "summary" && <InvoiceLinePagination query={lineQuery} total={inv.lineCount} />}
                    {lines.length > 0 && (<>
                    <div className="desktop-only-table">
                      <div style={{ display: "grid", gridTemplateColumns: "36px 130px 1fr 60px 90px 100px", gap: 0, padding: "12px 32px", background: T.surfaceSoft, fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.7, color: T.subtle, borderBottom: `1px solid ${T.borderSoft}` }}>
                        <div>#</div><div>Type</div><div>Description</div><div style={{ textAlign: "right" }}>Qty</div><div style={{ textAlign: "right" }}>Rate</div><div style={{ textAlign: "right" }}>Amount</div>
                      </div>
                      {lines.map((l: any, i: number) => (
                        <div key={i} style={{ display: "grid", gridTemplateColumns: "36px 130px 1fr 60px 90px 100px", gap: 0, padding: "14px 32px", borderBottom: `1px solid ${T.borderSoft}`, alignItems: "start", fontSize: 12 }}>
                          <div className="mono" style={{ color: T.subtle }}>{lineQuery.lineOffset + i + 1}</div>
                          <div style={{ color: T.inkSoft, fontWeight: 500 }}>{l.type}</div>
                          <div style={{ color: T.ink, lineHeight: 1.55, paddingRight: 14 }}>{l.desc}</div>
                          <div className="mono" style={{ textAlign: "right", color: T.muted }}>{l.qty}</div>
                          <div className="mono" style={{ textAlign: "right", color: T.muted }}>{fmt(l.rate)}</div>
                          <div className="mono" style={{ textAlign: "right", fontWeight: 600, color: T.ink }}>{fmt(Math.round(l.amount * 100) / 100)}</div>
                        </div>
                      ))}
                    </div>
                    <div className="mobile-only-cards">
                      {lines.map((line: any, i: number) => (
                        <div
                          key={i}
                          style={{
                            padding: "14px 0",
                            borderBottom: `1px solid ${T.borderSoft}`,
                          }}
                        >
                          <div style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "flex-start",
                            marginBottom: 6,
                          }}>
                            <div>
                              <div style={{
                                fontSize: 13,
                                fontWeight: 600,
                                color: T.ink,
                                marginBottom: 2,
                              }}>
                                {lineQuery.lineOffset + i + 1}. {line.lineType || line.type}
                              </div>
                              <div style={{
                                fontSize: 12,
                                color: T.muted,
                              }}>
                                {line.description || line.desc}
                              </div>
                            </div>
                            <div className="numeric-readable" style={{
                              fontSize: 14,
                              fontWeight: 700,
                              color: T.ink,
                              textAlign: "right",
                              flexShrink: 0,
                              marginLeft: 12,
                            }}>
                              {fmt(Math.round(((line.qty || 1) * (line.rate || 0)) * 100) / 100)}
                            </div>
                          </div>
                          <div className="numeric-readable" style={{
                            display: "flex",
                            gap: 16,
                            fontSize: 11,
                            color: T.muted,
                          }}>
                            <span>Qty: {line.qty || 1}</span>
                            <span>Rate: {fmt(line.rate || 0)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                    </>)}
                  </div>

                  {/* Totals */}
                  <div className="invoice-totals-section" style={{ padding: "22px 32px", display: "flex", justifyContent: "flex-end" }}>
                    <div style={{ width: 300 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "6px 0" }}>
                        <span style={{ color: T.muted }}>Subtotal</span>
                        <span className="mono" style={{ color: T.ink, fontWeight: 500 }}>{fmt(Math.round(inv.subtotal * 100) / 100)}</span>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "6px 0", borderBottom: `1px solid ${T.border}` }}>
                        <span style={{ color: T.muted }}>Sales tax</span>
                        <span className="mono" style={{ color: T.ink, fontWeight: 500 }}>{fmt(Math.round(inv.salesTax * 100) / 100)}</span>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0 0" }}>
                        <span style={{ fontSize: 14, fontWeight: 700, color: T.ink }}>Total</span>
                        <span className="numeric-readable" style={{ fontSize: 26, color: T.ink, fontWeight: 750 }}>{fmt(Math.round(inv.total * 100) / 100)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Rejected reason */}
                  {inv.state === "rejected" && (inv.rejectionReason || inv.reason) && (
                    <div style={{ padding: "16px 32px", background: T.dangerSoft, borderTop: `1px solid ${T.danger}22` }}>
                      <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.danger, marginBottom: 4 }}>Rejection reason</div>
                      <div style={{ fontSize: 12, color: "#8B2C20" }}>{inv.rejectionReason || inv.reason}</div>
                    </div>
                  )}

                  {/* Footer — ways to pay (placeholder until Jeremy confirms) */}
                  <div style={{ padding: "18px 32px", background: T.surfaceSoft, borderTop: `1px solid ${T.borderSoft}`, fontSize: 11, color: T.subtle, textAlign: "center" }}>
                    Payment terms: {inv.terms || "Net 30"} · Questions? {contractorProfile?.email || contractorName}{contractorProfile?.phone ? ` · ${contractorProfile.phone}` : ""}
                  </div>
                </div>
              </div>
            );
          })()}


      {rejectDismissal.dialog}{correctionDismissal.dialog}{holdDismissal.dialog}
    </>
  );
}
