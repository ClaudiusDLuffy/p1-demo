"use client";
// @ts-nocheck

import { apiFetch } from "../../lib/errors/apiFetch";
import { safeErrorMessage } from "../../lib/errors/normalizeUnknown";
import { billingWorkOrderVisitsKey, directoryActorScope } from "../../lib/counts/queryKeys";
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { useQuery } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Modal } from "../../components/ui/Modal";
import { BtnSpinner } from "../../components/ui/BtnSpinner";
import { CapitalWorkOrderBadge } from "../../components/ui/CapitalWorkOrderBadge";
import { Ico } from "../../components/ui/Ico";
import { Sel } from "../../components/ui/Sel";
import { PRIORITY, T, SEVEN_STAFF_BILL_TO } from "../../lib/constants";
import {
  calculateTrips,
  defaultLineTaxable,
  stateCodeFromWorkOrder,
  timezoneForWorkOrder,
} from "../../lib/billingRules";
import {
  billingTaxEquipmentText,
  resolveBillingLineTaxability,
} from "../../lib/billingTaxRules";
import {
  applyStaffBillingPartsMarkup,
  importedStaffBillingRate,
  isStaffBillingPartsLine,
  normalizeImportedStaffBillingLineType,
  normalizeStaffBillingLineType,
  staffBillingDescriptionPlaceholder,
  staffBillingMarkupPercent,
  STAFF_BILLING_LINE_TYPES,
} from "../../lib/staffBilling";
import { billingWorkOrderOptions } from "../../lib/billingWorkOrderOptions";
import {
  countWorkOrderBoundBillingLines,
  makeWorkOrderBoundBillingLinesManual,
} from "./billingSourceWorkOrderChange";
import { isCapitalWorkOrder } from "../../lib/workOrderView";
import { requiresVisitDurationReview, VISIT_DURATION_REVIEW_MESSAGE } from "../../lib/visitDurationReview";
import { supabase } from "../../lib/supabase/client";
import BillingWorkOrderActivityPanel from "./BillingWorkOrderActivityPanel";
import SourceContractorInvoiceDrawer from "./SourceContractorInvoiceDrawer";
import {
  BILLING_DRAFT_MAX_AGE_MS,
  createBillingDraftPayload,
  validateBillingDraft,
  type BillingDraftPayload,
} from "../../lib/billingDraftPersistence";
import { browserDraftSession } from "../../lib/drafts/browserDraftSession";
import type { DraftLease } from "../../lib/drafts/draftSession";
import { useUnsavedChangesGuard } from "../../lib/forms/useUnsavedChangesGuard";
import { invoiceQuantityInputConstraints } from "../../lib/invoiceQuantity";
import {
  captureStaffInvoiceSnapshot,
  createStaffFinancialAttempt,
  recordStaffFinancialAttemptError,
  type StaffInvoiceSnapshot,
} from "../../lib/staffFinancialClient";
import { isInvoiceController } from "../../lib/staffPermissions";
import {
  initialStaffBillingTerms,
  nextStaffBillingDueDate,
  STAFF_BILLING_TERMS_OPTIONS,
} from "../../lib/staffBillingTerms";
import { summarizeInvoiceLineTypes } from "../../lib/invoiceLineSubtotals";
import {
  mapVerifiedLocationTaxRate,
  postalCodeFromAddress,
} from "../../lib/locationTax";
import {
  useWorkOrderByIdQuery,
  useBillableP1PartsQuery,
  useWorkOrderDetailsQuery,
  useWorkOrdersPageQuery,
} from "../work-orders/queries";
import { useInvoiceByIdQuery, useInvoicesPageQuery } from "../invoices/queries";
import { useBillingInvoicePageQuery, useBillingTaxRulesQuery } from "./queries";
import { loadAllWorkOrderVisits } from "../../lib/db";
import { useInvoiceDocumentAction } from "../invoices/useInvoiceDocumentAction";
import { MAX_COMPLETE_INVOICE_BYTES } from "../invoices/invoiceDocumentRead";
import { AppError } from "../../lib/errors/AppError";
import {
  QUICKBOOKS_EQUIPMENT_TAGS,
  resolveQuickBooksEquipmentTag,
} from "../../lib/quickBooksEquipmentTags";
import { scrollWithinContainer } from "../../lib/forms/scrollWithinContainer";
import { firstValidationIssue } from "../../lib/forms/validationErrors";
import {
  financialValidationFocusPath,
  firstFinancialValidationIssue,
} from "../../lib/forms/financialValidationErrors";
import { StaffFinancialLineInputSchema } from "../../lib/staffInvoiceContracts";
import BillingPartPriceEditor from "./BillingPartPriceEditor";
import { retainBillingPartDescription } from "./billingPartDescription";
import { correctedPartPrice, effectivePartPriceCost, refreshedP1PartPrice } from "../../lib/billingPartPriceCorrection";

const BillingLineSchema = StaffFinancialLineInputSchema;
type PendingWorkOrderChange = {
  fromWorkOrderId: string;
  workOrderId: string;
  sourceInvoiceNumbers: string[];
};

const decimalScale = (value: number) => {
  const [coefficient, exponent = "0"] = value.toString().toLowerCase().split("e");
  return Math.max(0, (coefficient.split(".")[1]?.length || 0) - Number(exponent));
};

const OptionalTaxAmountSchema = z.preprocess(
  value => {
    if (value === "" || value == null) return undefined;
    const parsed = Number(value);
    return Number.isNaN(parsed) ? value : parsed;
  },
  z.number().finite().nonnegative("Sales tax must be zero or greater")
    .max(99_999_999.99, "Sales tax exceeds the supported amount")
    .refine(value => decimalScale(value) <= 2, "Sales tax may have at most 2 decimal places")
    .optional(),
);

const OptionalTaxRateSchema = z.preprocess(
  value => {
    if (value === "" || value == null) return undefined;
    const parsed = Number(value);
    return Number.isNaN(parsed) ? value : parsed;
  },
  z.number()
    .finite()
    .min(0, "Tax rate must be between 0% and 100%")
    .max(100, "Tax rate must be between 0% and 100%")
    .refine(value => decimalScale(value) <= 6, "Tax rate may have at most 6 decimal places")
    .optional(),
);

const IsoInvoiceDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine(value => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Date is invalid");
const OptionalIsoInvoiceDateSchema = z.union([
  IsoInvoiceDateSchema,
  z.literal(""),
]).optional();
const InvoiceTextSchema = (maximum: number) => z.string().trim().max(maximum)
  .refine(value => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value), "Control characters are not allowed");

const BillingInvoiceSchema = z.object({
  num: InvoiceTextSchema(80).min(1, "Invoice number is required"),
  invoiceDate: IsoInvoiceDateSchema,
  serviceDate: OptionalIsoInvoiceDateSchema,
  dueDate: OptionalIsoInvoiceDateSchema,
  workOrderId: InvoiceTextSchema(120).optional(),
  territory: InvoiceTextSchema(200).min(1, "Territory is required"),
  equipmentTag: z.enum(QUICKBOOKS_EQUIPMENT_TAGS),
  storeNumber: InvoiceTextSchema(80).min(1, "Store number is required"),
  storeAddress: InvoiceTextSchema(1000).optional(),
  terms: InvoiceTextSchema(200).min(1, "Payment terms are required"),
  cme: InvoiceTextSchema(200).optional(),
  taxState: z.string().trim().max(2).refine(value => !value || /^[a-z]{2}$/i.test(value), "Use a two-letter state code").optional(),
  taxRateOverride: OptionalTaxRateSchema,
  salesTaxOverride: OptionalTaxAmountSchema,
  state: z.enum(["draft", "submitted"]),
  lines: z.array(BillingLineSchema).min(1, "At least one line item is required"),
});

const dateInputValue = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};
const todayIso = () => dateInputValue(new Date());

const amount = (line: any) => (Number(line?.qty) || 0) * (Number(line?.rate) || 0);
const money = (value: number) => Math.round(value * 100) / 100;
const KNOWN_TERRITORIES = ["Virginia", "Texas", "Florida"] as const;

const territoryFromState = (state: unknown) => {
  const code = String(state || "").trim().toUpperCase();
  if (code === "VA") return "Virginia";
  if (code === "TX") return "Texas";
  if (code === "FL") return "Florida";
  return "";
};

const QUICK_ADD_LINES = [
  { label: "Labor", type: "Labor", desc: "", rate: 110 },
  { label: "OT Labor", type: "OT Labor", desc: "", rate: 165 },
  { label: "Parts", type: "Parts/Hardware", desc: "", rate: undefined },
  { label: "Travel", type: "Travel", desc: "", rate: 110 },
  { label: "Warranty", type: "Warranty", desc: "Warranty repair — no charge", rate: 0 },
  { label: "Refrigerant", type: "Parts/Hardware", desc: "Refrigerant", rate: 35 },
] as const;

const QUICK_ADD_PRESETS = [
  { label: "Field Wiring Kit", type: "Parts/Hardware", rate: 52 },
  { label: "TVRN", type: "Parts/Hardware", rate: 236 },
  { label: "Nitrogen", type: "Parts/Hardware", rate: 45 },
  { label: "Commercial Coil Cleaner", type: "Parts/Hardware", rate: 63 },
] as const;

const dateInTimeZone = (value: string | null | undefined, timeZone: string) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find(part => part.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
};

export default function BillingInvoiceCreateModal(props: any) {
  const {
    modal,
    currentUser,
    workOrders: suppliedWorkOrders = [],
    contractorInvoices: suppliedContractorInvoices = [],
    billingInvoices: suppliedBillingInvoices = [],
    editingInvoice,
    initialSourceInvoiceId,
    initialWorkOrderId,
    onClose,
    onCreated,
    onProfitCalculatorHostChange,
    onProfitValuesChange,
    fire,
    fmt,
  } = props;
  const readCompleteDocument = useInvoiceDocumentAction(currentUser, modal || "closed");
  const [submitting, setSubmitting] = useState(false);
  const [openPriceEditors, setOpenPriceEditors] = useState<Record<string, boolean>>({});
  const submittingRef = useRef(false);
  const [pullingLines, setPullingLines] = useState(false);
  const [woSearch, setWoSearch] = useState("");
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [pendingWorkOrderChange, setPendingWorkOrderChange] = useState<PendingWorkOrderChange | null>(null);
  const [sourceWorkOrderChangeNotice, setSourceWorkOrderChangeNotice] = useState("");
  const sourceReadIdentity = JSON.stringify([directoryActorScope(currentUser), modal, selectedSourceIds]);
  const latestSourceReadIdentity = useRef(sourceReadIdentity);
  latestSourceReadIdentity.current = sourceReadIdentity;
  const [partsMarkup, setPartsMarkup] = useState("25");
  const [customTerritory, setCustomTerritory] = useState(false);
  const [draggingLine, setDraggingLine] = useState<number | null>(null);
  const [sourceSnapshots, setSourceSnapshots] = useState<Record<string, any>>({});
  const [sourcePreviewId, setSourcePreviewId] = useState<string | null>(null);
  const [taxRates, setTaxRates] = useState<any[]>([]);
  const [taxRateLoadError, setTaxRateLoadError] = useState("");
  const [numberEdited, setNumberEdited] = useState(false);
  const [numberPreviewError, setNumberPreviewError] = useState("");
  const [draftState, setDraftState] = useState<"idle" | "restored" | "saved" | "saving" | "error">("idle");
  const formId = useId();
  const editorScope = JSON.stringify([directoryActorScope(currentUser), modal, editingInvoice?.id || "new", initialWorkOrderId, initialSourceInvoiceId]);
  const editorSession = useRef({ scope: editorScope, generation: 0 });
  if (editorSession.current.scope !== editorScope) {
    editorSession.current = { scope: editorScope, generation: editorSession.current.generation + 1 };
    submittingRef.current = false;
  }
  useEffect(() => { if (editorSession.current.generation > 0) setSubmitting(false); }, [editorScope]);
  const draftLease = useRef<DraftLease<BillingDraftPayload> | null>(null);
  const externalDraftBaseline = useRef("");
  const restoredDirty = useRef(false);
  const latestDirty = useRef(false);
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  const initializedFor = useRef<string | null>(null);
  const financialAttempt = useRef(createStaffFinancialAttempt());
  const financialSnapshot = useRef<{ key: string; value: StaffInvoiceSnapshot } | null>(null);
  const [financialContextState, setFinancialContextState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [financialContextReload, setFinancialContextReload] = useState(0);
  const editingVersionSnapshot = useRef<unknown>(null);
  const previousInvoiceDate = useRef("");
  const previousTerms = useRef("");
  const previousWorkOrderId = useRef("");
  const skipRestoredWorkOrderHydration = useRef<string | null>(null);
  const hydratedWorkOrderId = useRef<string | null>(null);
  const workOrderSelectionAuthored = useRef(false);
  const draftHydrated = useRef(false);
  useEffect(() => () => {
    editorSession.current = { ...editorSession.current, generation: editorSession.current.generation + 1 };
    draftLease.current?.close(); draftLease.current = null; draftHydrated.current = false;
    initializedFor.current = null;
  }, []);
  const draftSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const numberEditedRef = useRef(false);
  const numberInputRef = useRef<HTMLInputElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const [validationNotice, setValidationNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const selectAllTaxableRef = useRef<HTMLInputElement | null>(null);
  const p1PartsHydratedFor = useRef<string | null>(null);
  const isEditing = !!editingInvoice?.id;
  const controller = isInvoiceController(currentUser);
  const draftStorageKey = `${currentUser?.id || "disabled"}:${editingInvoice?.id || `new:${initialWorkOrderId || initialSourceInvoiceId || "standalone"}`}`;

  const initialToday = todayIso();
  const {
    register,
    handleSubmit,
    control,
    watch,
    reset,
    setValue,
    getValues,
    clearErrors,
    trigger,
    formState: { errors, isDirty },
  } = useForm({
    resolver: zodResolver(BillingInvoiceSchema),
    shouldFocusError: false,
    defaultValues: {
      num: "",
      invoiceDate: initialToday,
      serviceDate: "",
      ...initialStaffBillingTerms({ invoiceDate: initialToday }),
      workOrderId: "",
      territory: "",
      equipmentTag: "7-ELEVEN: Miscellaneous",
      storeNumber: "",
      storeAddress: "",
      cme: "",
      taxState: "",
      taxRateOverride: "",
      salesTaxOverride: "",
      state: "submitted",
      lines: [],
    },
  });

  const numberField = register("num", {
    onChange: () => { numberEditedRef.current = true; setNumberEdited(true); },
  });
  const workOrderIdField = register("workOrderId");
  const { fields, append, remove, replace, move } = useFieldArray({ control, name: "lines" });
  const hasOpenPriceEditor = fields.some(field => openPriceEditors[field.id]);
  const watchedLines = watch("lines");
  const lines = useMemo(() => watchedLines || [], [watchedLines]);
  const allLinesTaxable = lines.length > 0
    && lines.every((line: any) => Boolean(line?.isTaxable));
  const someLinesTaxable = lines.some((line: any) => Boolean(line?.isTaxable));
  const subtotal = lines.reduce((sum: number, line: any) => sum + amount(line), 0);
  const selectedWorkOrderId = watch("workOrderId");
  const financialContextKey = `${editingInvoice?.id || "new"}:${selectedWorkOrderId || "standalone"}`;
  const financialContextReady = financialContextState === "ready"
    && financialSnapshot.current?.key === financialContextKey;
  const territory = String(watch("territory") || "");
  const invoiceDate = watch("invoiceDate");
  const terms = watch("terms");
  const serviceDate = watch("serviceDate");
  const taxState = String(watch("taxState") || "").toUpperCase();
  const storeAddress = String(watch("storeAddress") || "");
  const taxRateOverride = watch("taxRateOverride");
  const salesTaxOverride = watch("salesTaxOverride");

  const deferredWoSearch = useDeferredValue(woSearch.trim());
  const deferredStoreAddress = useDeferredValue(storeAddress.trim());
  const requestedWorkOrderId = selectedWorkOrderId
    || editingInvoice?.wot
    || initialWorkOrderId
    || "";
  const workOrderOptionsQuery = useWorkOrdersPageQuery({
    scope: "all",
    search: deferredWoSearch,
    sort: "newest",
    limit: 30,
  }, modal === "createBillingInvoice", undefined, { countEnabled: false });
  const {
    data: exactWorkOrder,
    refetch: refetchExactWorkOrder,
  } = useWorkOrderByIdQuery(
    requestedWorkOrderId,
    modal === "createBillingInvoice" && Boolean(requestedWorkOrderId),
  );
  const { data: initialSourceInvoice } = useInvoiceByIdQuery(
    initialSourceInvoiceId,
    modal === "createBillingInvoice" && Boolean(initialSourceInvoiceId),
  );
  const initialSourceWorkOrderId = String(
    (initialSourceInvoice as { wot?: string | null } | null | undefined)?.wot
      || initialSourceInvoice?.workOrderId
      || "",
  );
  const sourceInvoiceQuery = useInvoicesPageQuery({
    state: "all",
    workOrderId: selectedWorkOrderId || initialSourceWorkOrderId || null,
    sort: "recent",
    limit: 100,
  }, modal === "createBillingInvoice" && Boolean(
    selectedWorkOrderId || initialSourceWorkOrderId,
  ), undefined, { countEnabled: false });
  const staffInvoiceQuery = useBillingInvoicePageQuery({
    queue: "work_order",
    workOrderId: selectedWorkOrderId || editingInvoice?.wot || initialWorkOrderId || null,
    sort: "recent",
    direction: "desc",
    limit: 100,
  }, modal === "createBillingInvoice" && Boolean(
    selectedWorkOrderId || editingInvoice?.wot || initialWorkOrderId,
  ));
  const billableP1PartsQuery = useBillableP1PartsQuery(
    selectedWorkOrderId,
    editingInvoice?.id || null,
    modal === "createBillingInvoice" && Boolean(selectedWorkOrderId),
  );
  const billingTaxRulesQuery = useBillingTaxRulesQuery(
    modal === "createBillingInvoice",
  );
  const workOrders = useMemo(() => {
    const rows = [
      ...(workOrderOptionsQuery.data?.items || []),
      ...suppliedWorkOrders,
      ...(exactWorkOrder ? [exactWorkOrder] : []),
    ];
    return [...new Map(rows.map((workOrder: any) => [workOrder.id, workOrder])).values()];
  }, [exactWorkOrder, suppliedWorkOrders, workOrderOptionsQuery.data?.items]);
  const contractorInvoices = useMemo(() => {
    const rows = [
      ...(sourceInvoiceQuery.data?.items || []),
      ...suppliedContractorInvoices,
      ...(initialSourceInvoice ? [initialSourceInvoice] : []),
    ];
    return [...new Map(rows.map((invoice: any) => [invoice.id, invoice])).values()];
  }, [initialSourceInvoice, sourceInvoiceQuery.data?.items, suppliedContractorInvoices]);
  const billingInvoices = useMemo(() => {
    const rows = [
      ...(staffInvoiceQuery.data?.items || []),
      ...suppliedBillingInvoices,
      ...(editingInvoice ? [editingInvoice] : []),
    ];
    return [...new Map(rows.map((invoice: any) => [invoice.id, invoice])).values()];
  }, [editingInvoice, staffInvoiceQuery.data?.items, suppliedBillingInvoices]);
  const activeWorkOrders = useMemo(
    () => workOrders.filter((wo: any) =>
      wo.status !== "closed" || wo.id === editingInvoice?.wot,
    ),
    [editingInvoice?.wot, workOrders],
  );
  const selectedWorkOrderBase = useMemo(
    () => activeWorkOrders.find((wo: any) => wo.id === selectedWorkOrderId) || null,
    [activeWorkOrders, selectedWorkOrderId],
  );
  const { data: selectedWorkOrderDetails } = useWorkOrderDetailsQuery(
    selectedWorkOrderBase,
    modal === "createBillingInvoice" && Boolean(selectedWorkOrderId),
    undefined,
    { countEnabled: false },
  );
  const completeVisitsQuery = useQuery({
    queryKey: billingWorkOrderVisitsKey(selectedWorkOrderId, directoryActorScope(currentUser)),
    queryFn: ({ signal }) => loadAllWorkOrderVisits(String(selectedWorkOrderId), signal),
    enabled: modal === "createBillingInvoice" && Boolean(selectedWorkOrderId) && currentUser?.active === true,
    staleTime: 30_000,
  });
  const selectedWorkOrder = useMemo(
    () => {
      if (!selectedWorkOrderBase) return null;
      const merged = selectedWorkOrderDetails
        ? { ...selectedWorkOrderBase, ...selectedWorkOrderDetails }
        : selectedWorkOrderBase;
      return completeVisitsQuery.data
        ? { ...merged, visits: completeVisitsQuery.data }
        : merged;
    },
    [completeVisitsQuery.data, selectedWorkOrderBase, selectedWorkOrderDetails],
  );
  const billingTaxRules = useMemo(() => billingTaxRulesQuery.data || [], [billingTaxRulesQuery.data]);
  const taxabilityForLine = useCallback((type: unknown, description: unknown) =>
    resolveBillingLineTaxability(
      billingTaxRules,
      {
        equipmentText: billingTaxEquipmentText(selectedWorkOrder),
        lineType: type,
        description,
      },
      defaultLineTaxable(type, description),
    ), [billingTaxRules, selectedWorkOrder]);
  const texasLocationTaxQuery = useQuery({
    queryKey: [
      "verified-location-tax-rate",
      deferredStoreAddress,
      selectedWorkOrder?.city || "",
      selectedWorkOrder?.storeCounty || selectedWorkOrder?.store_county || "",
      selectedWorkOrder?.storePostalCode || selectedWorkOrder?.store_postal_code || "",
      serviceDate || invoiceDate || "",
    ],
    queryFn: async () => {
      const { data, error } = await (supabase() as any).rpc(
        "resolve_location_sales_tax_rate",
        {
          p_address: deferredStoreAddress,
          p_city: selectedWorkOrder?.city || null,
          p_county: selectedWorkOrder?.storeCounty
            || selectedWorkOrder?.store_county
            || null,
          p_state: "TX",
          p_postal_code: selectedWorkOrder?.storePostalCode
            || selectedWorkOrder?.store_postal_code
            || postalCodeFromAddress(deferredStoreAddress)
            || null,
          p_on_date: serviceDate || invoiceDate || todayIso(),
        },
      );
      if (error) throw error;
      return mapVerifiedLocationTaxRate(data);
    },
    enabled: modal === "createBillingInvoice"
      && taxState === "TX"
      && deferredStoreAddress.length >= 6,
    staleTime: 5 * 60_000,
  });
  const verifiedLocationTaxRate = texasLocationTaxQuery.data || null;
  const isCapitalQuote = editingInvoice?.documentKind === "capital_quote"
    || (!editingInvoice && selectedWorkOrder?.isCapital && selectedWorkOrder?.status === "capital");
  const isCapitalFinalInvoice = Boolean(
    editingInvoice?.sourceCapitalQuoteId
    || (!editingInvoice
      && selectedWorkOrder?.isCapital
      && ["pending_invoice", "pending_payment"].includes(selectedWorkOrder?.status)),
  );
  const selectedTimeZone = timezoneForWorkOrder(selectedWorkOrder);
  const selectedTrips = useMemo(() => {
    if (selectedWorkOrderId && !completeVisitsQuery.isSuccess) return [];
    const visits = (selectedWorkOrder?.visits || [])
      .filter((visit: any) => visit?.checkInAt)
      .map((visit: any) => ({
        id: visit.id,
        checkInAt: visit.checkInAt,
        checkOutAt: visit.checkOutAt || null,
        closureKind: visit.closureKind || null,
        durationReviewRequired: visit.durationReviewRequired === true,
      }));
    if (visits.length > 0) return calculateTrips(visits, selectedTimeZone);
    if (!selectedWorkOrder?.startTimeRaw) return [];
    return calculateTrips([{
      id: "legacy",
      checkInAt: selectedWorkOrder.startTimeRaw,
      checkOutAt: selectedWorkOrder.endTimeRaw || null,
    }], selectedTimeZone);
  }, [completeVisitsQuery.isSuccess, selectedTimeZone, selectedWorkOrder, selectedWorkOrderId]);
  const tripTotals = useMemo(
    () => selectedTrips.reduce(
      (totals: any, trip: any) => ({
        totalHours: totals.totalHours + trip.totalHours,
        regularHours: totals.regularHours + trip.regularHours,
        overtimeHours: totals.overtimeHours + trip.overtimeHours,
      }),
      { totalHours: 0, regularHours: 0, overtimeHours: 0 },
    ),
    [selectedTrips],
  );

  const activeTaxRate = useMemo(() => {
    if (!taxState) return null;
    if (taxState === "TX") {
      return verifiedLocationTaxRate
        ? {
            rate: verifiedLocationTaxRate.rate,
            effective_from: verifiedLocationTaxRate.effectiveFrom,
            effective_to: verifiedLocationTaxRate.effectiveTo,
            source: "verified_location",
          }
        : null;
    }
    const onDate = serviceDate || invoiceDate || todayIso();
    return taxRates
      .filter((rate: any) =>
        String(rate.state_code || "").toUpperCase() === taxState
        && (!rate.effective_from || rate.effective_from <= onDate)
        && (!rate.effective_to || rate.effective_to >= onDate),
      )
      .sort((a: any, b: any) =>
        String(b.effective_from || "").localeCompare(String(a.effective_from || "")),
      )[0] || null;
  }, [invoiceDate, serviceDate, taxRates, taxState, verifiedLocationTaxRate]);
  const configuredTaxRate = activeTaxRate ? Number(activeTaxRate.rate || 0) : null;
  const texasLocationTaxError = taxState === "TX" && texasLocationTaxQuery.isError
    ? "The verified Texas location-rate lookup is unavailable."
    : "";
  const taxableSubtotal = lines.reduce(
    (sum: number, line: any) => sum + (line?.isTaxable ? amount(line) : 0),
    0,
  );
  const hasTaxRateOverride = taxRateOverride !== ""
    && taxRateOverride != null
    && Number.isFinite(Number(taxRateOverride))
    && Number(taxRateOverride) >= 0
    && Number(taxRateOverride) <= 100;
  const manualTaxRate = hasTaxRateOverride
    ? Number(taxRateOverride) / 100
    : null;
  const effectiveTaxRate = manualTaxRate ?? configuredTaxRate;
  const hasSalesTaxOverride = salesTaxOverride !== ""
    && salesTaxOverride != null
    && Number.isFinite(Number(salesTaxOverride))
    && Number(salesTaxOverride) >= 0;
  const rateBasedSalesTax = effectiveTaxRate == null
    ? 0
    : money(taxableSubtotal * effectiveTaxRate);
  const salesTax = hasSalesTaxOverride
    ? money(Number(salesTaxOverride))
    : rateBasedSalesTax;
  const total = subtotal + salesTax;
  // Watched nested fields can change without a new array identity. Recompute
  // this small display summary so category amounts stay in sync with the rows.
  const lineTypeSummary = summarizeInvoiceLineTypes(lines, salesTax);

  const sourceOwnerById = useMemo(() => {
    const owners = new Map<string, { id: string; num: string }>();
    for (const invoice of billingInvoices || []) {
      for (const sourceId of invoice.sourceInvoiceIds || []) {
        owners.set(sourceId, { id: invoice.id, num: invoice.num });
      }
    }
    for (const invoice of contractorInvoices || []) {
      if (invoice.sourceStaffInvoiceId && !owners.has(invoice.id)) {
        owners.set(invoice.id, { id: invoice.sourceStaffInvoiceId, num: "another billing invoice" });
      }
    }
    return owners;
  }, [billingInvoices, contractorInvoices]);

  const availableSourceInvoices = useMemo(
    () => (contractorInvoices || []).filter((invoice: any) =>
      invoice.wot === selectedWorkOrderId
      && invoice.state !== "draft"
      && invoice.state !== "rejected"
      && (!controller || ["approved", "paid"].includes(invoice.state)),
    ),
    [contractorInvoices, controller, selectedWorkOrderId],
  );

  const selectedSourceInvoices = useMemo(
    () => availableSourceInvoices.filter((invoice: any) =>
      selectedSourceIds.includes(invoice.id),
    ).map((invoice: any) => sourceSnapshots[invoice.id] || invoice),
    [availableSourceInvoices, selectedSourceIds, sourceSnapshots],
  );

  const contractorCost = selectedSourceInvoices.reduce(
    (sum: number, invoice: any) => sum + Number(
      invoice.subtotal
      ?? Math.max(Number(invoice.total || 0) - Number(invoice.salesTax || 0), 0),
    ),
    0,
  );
  // Scope scratch values to this document. Unknown costs stay blank rather
  // than suggesting a zero-cost job; this callback never writes an invoice.
  const calculatorCost = selectedSourceInvoices.length ? contractorCost
    : lines.length && lines.every((line: any) => line.sourceUnitCost != null)
      ? lines.reduce((sum: number, line: any) => sum + Number(effectivePartPriceCost(line)) * Number(line.qty || 0), 0)
      : null;
  useEffect(() => {
    onProfitValuesChange?.({ context: `${editorScope}:${selectedWorkOrderId || "unlinked"}`,
      cost: calculatorCost, sell: subtotal });
    return () => onProfitValuesChange?.(null);
  }, [onProfitValuesChange, editorScope, selectedWorkOrderId, calculatorCost, subtotal]);
  const partsMarkupAmount = lines.reduce((sum: number, line: any) => {
    if (
      !isStaffBillingPartsLine(line.type)
      || line.sourceUnitCost == null
    ) return sum;
    return sum + Math.max(
      (Number(line.rate) - Number(effectivePartPriceCost(line))) * Number(line.qty || 0),
      0,
    );
  }, 0);
  const actualMargin = subtotal > 0 && contractorCost > 0
    ? ((subtotal - contractorCost) / subtotal) * 100
    : null;

  const workOrderOptions = useMemo(
    () => billingWorkOrderOptions(
      activeWorkOrders,
      woSearch,
      selectedWorkOrderId,
    ),
    [activeWorkOrders, selectedWorkOrderId, woSearch],
  );

  useEffect(() => {
    if (selectAllTaxableRef.current) {
      selectAllTaxableRef.current.indeterminate = someLinesTaxable
        && !allLinesTaxable;
    }
  }, [allLinesTaxable, someLinesTaxable]);

  const persistBillingDraft = useCallback(() => {
    if (!latestDirty.current) { setDraftState("idle"); return false; }
    if (
      modal !== "createBillingInvoice"
      || !draftHydrated.current
      || !latestDirty.current
      || typeof window === "undefined"
    ) return false;
    // A reload during revalidation must not replace a recoverable draft with
    // one that the restore boundary will reject, or pair it with another WO.
    const snapshot = financialSnapshot.current;
    if (!snapshot || snapshot.key !== financialContextKey) {
      setDraftState("error");
      return false;
    }
    try {
      const payload = createBillingDraftPayload({
        form: getValues(),
        selectedSourceIds,
        sourceSnapshots,
        partsMarkup,
        customTerritory,
        numberEdited,
        financialSnapshot: snapshot,
      });
      const result = draftLease.current?.save(payload);
      if (result?.status !== "persisted") { setDraftState("error"); return false; }
      setDraftSavedAt(result.savedAt);
      setDraftState("saved");
      return true;
    } catch {
      setDraftState("error");
      return false;
    }
  }, [
    customTerritory,
    financialContextKey,
    financialContextReady,
    getValues,
    modal,
    numberEdited,
    partsMarkup,
    selectedSourceIds,
    sourceSnapshots,
  ]);

  useEffect(() => {
    if (modal !== "createBillingInvoice") return;
    let cancelled = false;
    void (async () => {
      const sb = supabase();
      const { data, error } = await (sb as any)
        .from("state_sales_tax_rates")
        .select("state_code, rate, effective_from, effective_to")
        .order("state_code")
        .order("effective_from", { ascending: false });
      if (cancelled) return;
      if (error) {
        setTaxRates([]);
        setTaxRateLoadError("Tax rates are unavailable. Apply the billing pricing migration.");
        return;
      }
      setTaxRates(data || []);
      setTaxRateLoadError("");
    })();
    return () => {
      cancelled = true;
    };
  }, [modal]);

  useEffect(() => {
    if (modal !== "createBillingInvoice" || isEditing) return;
    let cancelled = false;
    void (async () => {
      try {
        const sb = supabase();
        const { data: sessionData } = await sb.auth.getSession();
        const token = sessionData.session?.access_token;
        if (!token) throw new Error("Your session expired. Sign in again.");
        const response = await apiFetch("/api/billing-invoices?nextNumber=1", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Invoice number is unavailable");
        if (cancelled) return;
        const preview = String(payload.num || "").trim();
        if (!preview) throw new Error("Invoice number is unavailable");
        setNumberPreviewError("");
        // Auto-generated values are previews only. Refresh an untouched value
        // every time the form opens, while preserving an intentional override.
        if (!numberEditedRef.current) {
          const input = numberInputRef.current;
          const replaceOnTyping = input?.value === "" && input.ownerDocument.activeElement === input;
          setValue("num", preview, { shouldValidate: true });
          // Preserve replacement selection when the preview arrives between
          // focus/select and the first keystroke, just like contractor entry.
          if (replaceOnTyping) input.select();
        }
      } catch (error) {
        if (cancelled) return;
        setNumberPreviewError(safeErrorMessage(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isEditing, modal, setValue]);

  useEffect(() => {
    if (modal !== "createBillingInvoice") {
      initializedFor.current = null;
      financialSnapshot.current = null;
      setFinancialContextState("idle");
      setActionError("");
      editingVersionSnapshot.current = null;
      draftHydrated.current = false;
      draftLease.current?.close();
      draftLease.current = null;
      return;
    }
    // A direct "create from contractor invoice" route resolves its source
    // asynchronously. Do not claim the initialization key until that exact
    // invoice is available or the form would remain permanently unhydrated.
    if (initialSourceInvoiceId && !initialSourceInvoice) return;
    const initializationKey = draftStorageKey + (editingInvoice?.id
      ? `edit:${editingInvoice.id}`
      : `create:${initialSourceInvoiceId || ""}:${initialWorkOrderId || ""}`);
    if (initializedFor.current === initializationKey) return;
    initializedFor.current = initializationKey;
    setActionError("");
    editingVersionSnapshot.current = editingInvoice || null;
    financialSnapshot.current = null;
    draftHydrated.current = false;

    const today = todayIso();
    const initialInvoiceDate = editingInvoice?.invoiceDateRaw || today;
    const resolvedInitialSourceInvoice = (contractorInvoices || []).find(
      (invoice: any) => invoice.id === initialSourceInvoiceId,
    );
    const resolvedInitialWorkOrderId = editingInvoice?.wot
      || resolvedInitialSourceInvoice?.wot
      || initialWorkOrderId
      || "";
    const initialForm = {
      num: editingInvoice?.num || "",
      invoiceDate: initialInvoiceDate,
      serviceDate: editingInvoice?.serviceDateRaw || "",
      ...initialStaffBillingTerms({
        invoiceDate: initialInvoiceDate,
        editing: isEditing,
        terms: editingInvoice?.terms,
        dueDate: editingInvoice?.dueDateRaw,
      }),
      workOrderId: resolvedInitialWorkOrderId,
      territory: editingInvoice?.territory
        || territoryFromState(
          editingInvoice?.taxState
          || stateCodeFromWorkOrder(
            activeWorkOrders.find((item: any) => item.id === resolvedInitialWorkOrderId),
          ),
        )
        || "",
      equipmentTag: editingInvoice?.equipmentTag
        || resolveQuickBooksEquipmentTag(
          activeWorkOrders.find((item: any) => item.id === resolvedInitialWorkOrderId),
        ),
      storeNumber: editingInvoice?.store || "",
      storeAddress: editingInvoice?.storeAddr || "",
      cme: editingInvoice?.cme || "",
      taxState: editingInvoice?.taxState || "",
      taxRateOverride: editingInvoice?.taxRate == null
        ? ""
        : Number(editingInvoice.taxRate) * 100,
      salesTaxOverride: editingInvoice?.taxRate == null && Number(editingInvoice?.salesTax || 0) > 0
        ? Number(editingInvoice.salesTax)
        : "",
      state: editingInvoice?.state === "draft" ? "draft" : "submitted",
      lines: editingInvoice?.lines?.length
        ? editingInvoice.lines.map((line: any) => ({
            type: normalizeStaffBillingLineType(line.type),
            desc: line.desc || line.description || "",
            qty: Number(line.qty || 1),
            rate: Number(line.rate || 0),
            isTaxable: !!line.isTaxable,
            taxTreatmentManual: true,
            sourceInvoiceLineId: line.sourceInvoiceLineId || null,
            sourceWorkOrderPartId: line.sourceWorkOrderPartId || null,
            ...(line.priceCorrection ? { priceCorrection: line.priceCorrection } : {}),
            sourceUnitCost: line.sourceUnitCost == null
              ? null
              : Number(line.sourceUnitCost),
            markupPercent: line.markupPercent == null
              ? null
              : Number(line.markupPercent),
          }))
        : [],
    };
    draftLease.current?.close();
    draftLease.current = currentUser?.active === false ? null : browserDraftSession()?.open(
      "staff-billing", editingInvoice?.id ? `edit:${editingInvoice.id}` : `new:${initialWorkOrderId || initialSourceInvoiceId || "standalone"}`,
      validateBillingDraft, BILLING_DRAFT_MAX_AGE_MS,
    ) ?? null;
    const storedDraft = draftLease.current?.read() ?? null;
    const storedWorkOrderId = String(storedDraft?.form?.workOrderId || "");
    const requestedWorkOrderMatches = !resolvedInitialWorkOrderId
      || storedWorkOrderId === resolvedInitialWorkOrderId;
    const restoredDraft = storedDraft && requestedWorkOrderMatches && storedDraft.financialSnapshot
      ? storedDraft
      : null;
    // Retain the original expected versions with restored values. Never combine an old draft with fresh write authority.
    const restoredSnapshot = restoredDraft?.financialSnapshot;
    financialSnapshot.current = restoredSnapshot ? { key: restoredSnapshot.key,
      value: { workOrderId: restoredSnapshot.value.workOrderId ?? null, expectedInvoiceVersion: restoredSnapshot.value.expectedInvoiceVersion ?? null,
        expectedAssignmentVersion: restoredSnapshot.value.expectedAssignmentVersion ?? null, expectedWorkflowCycle: restoredSnapshot.value.expectedWorkflowCycle ?? null } } : null;
    restoredDirty.current = !!restoredDraft;
    const formToLoad = restoredDraft?.form || initialForm;
    previousInvoiceDate.current = String(formToLoad.invoiceDate || initialInvoiceDate);
    previousTerms.current = String(formToLoad.terms || "");
    previousWorkOrderId.current = String(formToLoad.workOrderId || resolvedInitialWorkOrderId);
    hydratedWorkOrderId.current = null;
    workOrderSelectionAuthored.current = false;
    reset(formToLoad as any);
    setWoSearch("");
    setSelectedSourceIds(restoredDraft?.selectedSourceIds || (
      editingInvoice?.sourceInvoiceIds
      || (resolvedInitialSourceInvoice?.id ? [resolvedInitialSourceInvoice.id] : [])
    ));
    setPendingWorkOrderChange(null);
    setSourceWorkOrderChangeNotice("");
    setSourceSnapshots(restoredDraft?.sourceSnapshots || Object.fromEntries(
      (editingInvoice?.sourceInvoices || []).map((invoice: any) => [invoice.id, invoice]),
    ));
    setPartsMarkup(restoredDraft?.partsMarkup || "25");
    setCustomTerritory(restoredDraft?.customTerritory ?? (
      !!editingInvoice?.territory
      && !KNOWN_TERRITORIES.includes(editingInvoice.territory)
    ));
    const restoredNumberEdited = restoredDraft?.numberEdited ?? isEditing;
    numberEditedRef.current = restoredNumberEdited;
    setNumberEdited(restoredNumberEdited);
    externalDraftBaseline.current = JSON.stringify([restoredDraft?.selectedSourceIds || editingInvoice?.sourceInvoiceIds
      || (resolvedInitialSourceInvoice?.id ? [resolvedInitialSourceInvoice.id] : []), restoredDraft?.partsMarkup || "25",
      restoredDraft?.customTerritory ?? (!!editingInvoice?.territory && !KNOWN_TERRITORIES.includes(editingInvoice.territory)), restoredNumberEdited]);
    setDraftSavedAt(restoredDraft?.savedAt || null);
    setDraftState(restoredDraft ? "restored" : "idle");
    skipRestoredWorkOrderHydration.current = restoredDraft
      ? String(restoredDraft.form.workOrderId || "")
      : null;
    draftHydrated.current = true;
  }, [
    activeWorkOrders,
    billingInvoices,
    contractorInvoices,
    currentUser,
    editingInvoice,
    initialSourceInvoice,
    initialSourceInvoiceId,
    initialWorkOrderId,
    isEditing,
    modal,
    reset,
    draftStorageKey,
  ]);

  useEffect(() => {
    if (modal !== "createBillingInvoice") return;
    if (isEditing && financialSnapshot.current?.key === financialContextKey) {
      setFinancialContextState("ready");
      return;
    }

    let cancelled = false;
    financialSnapshot.current = null;
    setFinancialContextState(selectedWorkOrderId ? "loading" : "ready");

    if (!selectedWorkOrderId) {
      try {
        financialSnapshot.current = {
          key: financialContextKey,
          value: captureStaffInvoiceSnapshot(editingVersionSnapshot.current, null),
        };
      } catch {
        financialSnapshot.current = null;
        setFinancialContextState("error");
      }
      return;
    }

    void refetchExactWorkOrder()
      .then(result => {
        if (cancelled) return;
        if (result.error) throw result.error;
        if (!result.data || result.data.id !== selectedWorkOrderId) {
          throw new Error("The selected work order could not be revalidated.");
        }
        financialSnapshot.current = {
          key: financialContextKey,
          value: captureStaffInvoiceSnapshot(
            editingVersionSnapshot.current,
            result.data,
          ),
        };
        setFinancialContextState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        financialSnapshot.current = null;
        setFinancialContextState("error");
      });

    return () => {
      cancelled = true;
    };
  }, [
    editingInvoice?.id,
    financialContextKey,
    financialContextReload,
    isEditing,
    modal,
    refetchExactWorkOrder,
    selectedWorkOrderId,
  ]);

  useEffect(() => {
    if (
      modal !== "createBillingInvoice"
      || !selectedWorkOrderId
      || !draftHydrated.current
      || !billableP1PartsQuery.isSuccess
      || hasOpenPriceEditor
    ) return;
    const partFingerprint = (billableP1PartsQuery.data || [])
      .map((part: any) => `${part.partId}:${part.qty}:${part.unitCost}:${part.markedUpUnitRate}`)
      .join("|");
    const hydrationKey = `${editingInvoice?.id || "new"}:${selectedWorkOrderId}:${partFingerprint}`;
    if (p1PartsHydratedFor.current === hydrationKey) return;
    p1PartsHydratedFor.current = hydrationKey;

    const currentLines = getValues("lines") || [];
    const existingPartIds = new Set(
      currentLines
        .map((line: any) => String(line?.sourceWorkOrderPartId || ""))
        .filter(Boolean),
    );
    const billablePartById = new Map(
      (billableP1PartsQuery.data || []).map((part: any) => [part.partId, part]),
    );
    let refreshedExisting = false;
    const normalizedCurrentLines = currentLines.map((line: any) => {
      const part = billablePartById.get(String(line?.sourceWorkOrderPartId || ""));
      if (!part) return line;
      const description = retainBillingPartDescription(line.desc,
        `P1 ordered part: ${part.description}${part.partNumber ? ` (${part.partNumber})` : ""}`);
      const normalized = {
        ...line,
        type: "Parts/Hardware",
        desc: description,
        qty: Number(part.qty || 1),
        ...refreshedP1PartPrice(Number(part.unitCost), line.priceCorrection),
        sourceInvoiceLineId: null,
        sourceWorkOrderPartId: part.partId,
        sourceUnitCost: Number(part.unitCost),
        isTaxable: line.taxTreatmentManual
          ? Boolean(line.isTaxable)
          : taxabilityForLine("Parts/Hardware", description).taxable,
      };
      if (
        normalized.type !== line.type
        || normalized.desc !== line.desc
        || normalized.qty !== Number(line.qty)
        || normalized.rate !== Number(line.rate)
        || normalized.sourceUnitCost !== Number(line.sourceUnitCost)
        || normalized.markupPercent !== (line.markupPercent == null ? null : Number(line.markupPercent))
      ) refreshedExisting = true;
      return normalized;
    });
    const additions = (billableP1PartsQuery.data || [])
      .filter((part: any) => !existingPartIds.has(part.partId))
      .map((part: any) => {
        const description = `P1 ordered part: ${part.description}${part.partNumber ? ` (${part.partNumber})` : ""}`;
        return {
          type: "Parts/Hardware",
          desc: description,
          qty: Number(part.qty || 1),
          rate: Number(part.markedUpUnitRate),
          isTaxable: taxabilityForLine("Parts/Hardware", description).taxable,
          taxTreatmentManual: false,
          sourceInvoiceLineId: null,
          sourceWorkOrderPartId: part.partId,
          sourceUnitCost: Number(part.unitCost),
          markupPercent: 25,
        };
      });
    if (additions.length === 0 && !refreshedExisting) return;
    replace([...normalizedCurrentLines, ...additions]);
    clearErrors("lines");
    if (additions.length > 0) {
      fire?.(`Added ${additions.length} P1-ordered part${additions.length === 1 ? "" : "s"} with 25% markup`);
    }
  }, [
    billableP1PartsQuery.data,
    billableP1PartsQuery.isSuccess,
    clearErrors,
    editingInvoice?.id,
    fire,
    getValues,
    hasOpenPriceEditor,
    modal,
    replace,
    selectedWorkOrderId,
    taxabilityForLine,
  ]);

  useEffect(() => {
    if (modal !== "createBillingInvoice" || !draftHydrated.current) return;
    const scheduleSave = () => {
      if (draftSaveTimer.current) clearTimeout(draftSaveTimer.current);
      if (!latestDirty.current) { setDraftState("idle"); return; }
      setDraftState("saving");
      draftSaveTimer.current = setTimeout(persistBillingDraft, 450);
    };
    const subscription = watch(scheduleSave);
    scheduleSave();
    window.addEventListener("beforeunload", persistBillingDraft);
    return () => {
      subscription.unsubscribe();
      if (draftSaveTimer.current) clearTimeout(draftSaveTimer.current);
      draftSaveTimer.current = null;
      window.removeEventListener("beforeunload", persistBillingDraft);
    };
  }, [modal, persistBillingDraft, watch]);

  useEffect(() => {
    if (modal !== "createBillingInvoice" || !draftHydrated.current) return;
    // reset() can run in an earlier effect of this same render. Read RHF's
    // current values so pre-reset watched defaults cannot overwrite a draft.
    const currentDate = getValues("invoiceDate");
    const currentTerms = getValues("terms");
    if (!currentDate) return;
    const nextDueDate = nextStaffBillingDueDate({
      invoiceDate: currentDate,
      terms: currentTerms,
      dueDate: getValues("dueDate"),
      previousInvoiceDate: previousInvoiceDate.current,
      previousTerms: previousTerms.current,
    });
    previousInvoiceDate.current = currentDate;
    previousTerms.current = currentTerms;
    if (nextDueDate !== null) setValue("dueDate", nextDueDate);
  }, [getValues, invoiceDate, modal, setValue, terms]);

  useEffect(() => {
    if (!selectedWorkOrderId) return;
    if (skipRestoredWorkOrderHydration.current === selectedWorkOrderId) {
      skipRestoredWorkOrderHydration.current = null;
      hydratedWorkOrderId.current = selectedWorkOrderId;
      return;
    }
    if (hydratedWorkOrderId.current === selectedWorkOrderId) return;
    const wo = selectedWorkOrder;
    if (!wo) return;
    hydratedWorkOrderId.current = selectedWorkOrderId;
    const shouldDirty = workOrderSelectionAuthored.current;
    setValue("storeNumber", wo.store || "", { shouldDirty, shouldValidate: true });
    setValue("storeAddress", wo.addr || "", { shouldDirty });
    const storeState = stateCodeFromWorkOrder(wo);
    setValue("taxState", storeState, { shouldDirty });
    setValue("territory", territoryFromState(storeState), {
      shouldDirty,
      shouldValidate: true,
    });
    if (!isEditing || editingInvoice?.wot !== wo.id || !editingInvoice?.equipmentTag) {
      setValue("equipmentTag", resolveQuickBooksEquipmentTag(wo), {
        shouldDirty,
        shouldValidate: true,
      });
    }
    setCustomTerritory(false);
    const latestVisitClockOut = [...(wo.visits || [])]
      .filter((visit: any) => visit?.checkOutAt)
      .sort((a: any, b: any) =>
        new Date(b.checkOutAt).getTime() - new Date(a.checkOutAt).getTime(),
      )[0]?.checkOutAt;
    const clockOutDate = dateInTimeZone(
      latestVisitClockOut || wo.endTimeRaw,
      timezoneForWorkOrder(wo),
    );
    if (clockOutDate && (!isEditing || editingInvoice?.wot !== wo.id || !editingInvoice?.serviceDateRaw)) {
      setValue("serviceDate", clockOutDate, { shouldDirty });
    }
    clearErrors("storeNumber");
  }, [
    clearErrors,
    editingInvoice?.serviceDateRaw,
    editingInvoice?.equipmentTag,
    editingInvoice?.wot,
    isEditing,
    selectedWorkOrder,
    selectedWorkOrderId,
    setValue,
  ]);

  useEffect(() => {
    if (previousWorkOrderId.current === selectedWorkOrderId) return;
    previousWorkOrderId.current = selectedWorkOrderId || "";
    p1PartsHydratedFor.current = null;
    setSelectedSourceIds([]);
    setSourceSnapshots({});
    setSourcePreviewId(null);
    setValue("taxRateOverride", "", { shouldDirty: true });
    setValue("salesTaxOverride", "", { shouldDirty: true });
  }, [selectedWorkOrderId, setValue]);

  useEffect(() => {
    if (modal !== "createBillingInvoice" || !billingTaxRulesQuery.isSuccess) return;
    lines.forEach((line: any, lineIndex: number) => {
      if (line?.taxTreatmentManual) return;
      const decision = taxabilityForLine(line?.type, line?.desc);
      if (Boolean(line?.isTaxable) === decision.taxable) return;
      setValue(`lines.${lineIndex}.isTaxable` as const, decision.taxable, {
        shouldDirty: false,
      });
    });
  }, [
    billingTaxRulesQuery.isSuccess,
    lines,
    modal,
    setValue,
    taxabilityForLine,
  ]);

  const resetAfterSaveOrDiscard = (requireRemoval = false) => {
    draftHydrated.current = false;
    if (draftSaveTimer.current) clearTimeout(draftSaveTimer.current);
    draftSaveTimer.current = null;
    const removed = draftLease.current?.discard() ?? true;
    if (!removed && requireRemoval) { setDraftState("error"); return false; }
    draftLease.current = null;
    financialAttempt.current.confirmed();
    financialSnapshot.current = null;
    const today = todayIso();
    draftHydrated.current = false;
    initializedFor.current = null;
    previousInvoiceDate.current = "";
    previousTerms.current = "";
    previousWorkOrderId.current = "";
    skipRestoredWorkOrderHydration.current = null;
    hydratedWorkOrderId.current = null;
    workOrderSelectionAuthored.current = false;
    p1PartsHydratedFor.current = null;
    reset({
      num: "",
      invoiceDate: today,
      serviceDate: "",
      ...initialStaffBillingTerms({ invoiceDate: today }),
      workOrderId: "",
      territory: "",
      equipmentTag: "7-ELEVEN: Miscellaneous",
      storeNumber: "",
      storeAddress: "",
      cme: "",
      taxState: "",
      taxRateOverride: "",
      salesTaxOverride: "",
      state: "submitted",
      lines: [],
    });
    clearErrors();
    setWoSearch("");
    setSelectedSourceIds([]);
    setSourceSnapshots({});
    setPartsMarkup("25");
    setCustomTerritory(false);
    numberEditedRef.current = false;
    setNumberEdited(false);
    setDraftState("idle");
    setDraftSavedAt(null);
    setDraggingLine(null);
    setValidationNotice("");
    setActionError("");
    return removed;
  };

  const dirty = hasOpenPriceEditor || isDirty || restoredDirty.current || JSON.stringify([selectedSourceIds, partsMarkup, customTerritory, numberEdited]) !== externalDraftBaseline.current;
  latestDirty.current = dirty;
  const dismissal = useUnsavedChangesGuard({ scopeKey: `${editorScope}:${editorSession.current.generation}`, dirty, enabled: modal === "createBillingInvoice" && currentUser?.active !== false,
    busy: submitting || pullingLines || hasOpenPriceEditor, persistence: draftState === "saving" ? "dirty_persisting" : draftState === "error" ? "persist_failed"
      : (draftState === "saved" || draftState === "restored") && draftLease.current?.isPersisted() ? "dirty_persisted" : "dirty_not_persisted",
    onClose: () => { draftLease.current?.close(); draftLease.current = null; onClose?.(); },
    onDiscard: () => resetAfterSaveOrDiscard(true),
    onKeepDraft: () => persistBillingDraft() && (draftLease.current?.isPersisted() ?? false),
  });
  const closeKeepingDraft = () => dismissal.requestClose("close_button");
  const discardAndClose = () => dismissal.requestClose("cancel_button");
  type HeaderField = "num" | "invoiceDate" | "serviceDate" | "dueDate" | "storeNumber" | "territory" | "equipmentTag" | "workOrderId" | "storeAddress" | "terms" | "cme";
  const fieldAria = (name: HeaderField) => ({ "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `${formId}-${name}-error` : undefined });
  const headerError = (name: HeaderField) => errors[name] ? <span id={`${formId}-${name}-error`} role="alert" style={{ display: "block", fontSize: 11, color: T.danger }}>{String(errors[name]?.message || "Review this field.")}</span> : null;
  const lineValidationIssue = errors.lines
    ? firstValidationIssue({ lines: errors.lines }, ["lines"])
    : null;
  const lineValidationIndex = lineValidationIssue
    ? /^lines\.(\d+)/.exec(lineValidationIssue.path)
    : null;
  const lineValidationMessage = lineValidationIssue
    ? `${lineValidationIndex ? `Line ${Number(lineValidationIndex[1]) + 1}: ` : ""}${lineValidationIssue.message}`
    : "Review the invoice line items.";
  const revealValidationIssue = (issue: { path: string }) => {
    const focusPath = financialValidationFocusPath(issue.path);
    window.requestAnimationFrame(() => {
      const form = formRef.current;
      if (!form) return;
      const explicit = Array.from(form.querySelectorAll<HTMLElement>("[data-validation-control]"))
        .find(control => control.dataset.validationControl === focusPath
          || control.dataset.validationControl === focusPath.split(".")[0]);
      const named = form.elements.namedItem(focusPath) as HTMLElement | RadioNodeList | null;
      const namedControl = named && "focus" in named ? named as HTMLElement : null;
      const visibleNamedControl = namedControl?.getAttribute?.("type") === "hidden"
        ? namedControl.parentElement?.querySelector<HTMLElement>("button, input:not([type=hidden]), textarea, select")
        : namedControl;
      const control = explicit || visibleNamedControl;
      if (!control) return;
      scrollWithinContainer(control.closest<HTMLElement>(".modal-inner"), control);
      control.focus({ preventScroll: true });
    });
  };
  const handleInvalid = (invalidErrors: Record<string, unknown>) => {
    setActionError("");
    const issue = firstValidationIssue(invalidErrors, [
      "num", "invoiceDate", "serviceDate", "dueDate", "workOrderId", "storeNumber",
      "territory", "equipmentTag", "terms", "cme", "taxState", "taxRateOverride",
      "salesTaxOverride", "lines",
    ]);
    const message = issue?.message || "Review the highlighted invoice fields.";
    setValidationNotice(`Invoice was not saved. ${message}`);
    if (!issue) return;
    revealValidationIssue(issue);
  };
  const submitValidInvoice = (state: "draft" | "submitted") => handleSubmit(data => {
    setValidationNotice("");
    setActionError("");
    return submit(data, state);
  }, handleInvalid);

  if (modal !== "createBillingInvoice") return null;
  if (editingInvoice?.projection && editingInvoice.projection !== "complete_document") return <Modal title="Invoice not ready to edit" onClose={onClose} width={420}>
    <p role="alert">The complete invoice has not been loaded. Close and reopen Edit before making changes.</p>
  </Modal>;

  const commitWorkOrderSelection = (workOrderId: string, keepLinesAsManual = false) => {
    let detachedLineCount = 0;
    if (keepLinesAsManual) {
      const result = makeWorkOrderBoundBillingLinesManual(getValues("lines") || []);
      detachedLineCount = result.detachedLineCount;
      if (detachedLineCount > 0) replace(result.lines);
      const sourceNumbers = pendingWorkOrderChange?.sourceInvoiceNumbers || [];
      const sourceDescription = sourceNumbers.length > 0
        ? ` Contractor invoice${sourceNumbers.length === 1 ? "" : "s"} ${sourceNumbers.map((number: string) => `#${number}`).join(", ")} remain on ${pendingWorkOrderChange.fromWorkOrderId || "their original work order"} and are not linked to this invoice.`
        : " The original contractor invoices remain on their work order and are not linked to this invoice.";
      setSourceWorkOrderChangeNotice(
        detachedLineCount > 0
          ? `${detachedLineCount} work-order-linked line${detachedLineCount === 1 ? " was" : "s were"} kept as manual line items.${sourceDescription} Review the amounts before saving.`
          : `Selected contractor source links were cleared; line values were unchanged.${sourceDescription} Review the invoice before saving.`,
      );
    } else {
      setSourceWorkOrderChangeNotice("");
    }
    workOrderSelectionAuthored.current = true;
    hydratedWorkOrderId.current = null;
    setValue("workOrderId", workOrderId, { shouldDirty: true, shouldValidate: true });
    setWoSearch("");
    setPendingWorkOrderChange(null);
  };

  const requestWorkOrderSelection = (workOrderId: string) => {
    if (hasOpenPriceEditor) {
      setActionError("Apply or cancel the open part price edit before changing work orders.");
      return;
    }
    const nextWorkOrderId = workOrderId || "";
    const currentWorkOrderId = selectedWorkOrderId || "";
    if (nextWorkOrderId === currentWorkOrderId) {
      setWoSearch("");
      return;
    }
    const sourceLineCount = countWorkOrderBoundBillingLines(getValues("lines") || []);
    if (selectedSourceIds.length > 0 || sourceLineCount > 0) {
      setPendingWorkOrderChange({
        fromWorkOrderId: currentWorkOrderId,
        workOrderId: nextWorkOrderId,
        sourceInvoiceNumbers: selectedSourceInvoices.map((invoice: { num?: string | number | null }) => String(invoice.num || "")).filter(Boolean),
      });
      return;
    }
    commitWorkOrderSelection(nextWorkOrderId);
  };

  const toggleSourceInvoice = (invoiceId: string) => {
    const owner = sourceOwnerById.get(invoiceId);
    if (owner && owner.id !== editingInvoice?.id) return;
    setSelectedSourceIds(current => current.includes(invoiceId)
      ? current.filter(id => id !== invoiceId)
      : [...current, invoiceId]);
  };

  const pullSourceLines = async () => {
    if (hasOpenPriceEditor) return;
    if (selectedSourceIds.length === 0) {
      fire?.("Select at least one contractor invoice");
      return;
    }
    const partMarkupPercent = Number(partsMarkup);
    if (!Number.isFinite(partMarkupPercent) || partMarkupPercent < 0 || partMarkupPercent > 999) {
      fire?.("Parts markup must be between 0 and 999 percent");
      return;
    }
    setPullingLines(true);
    try {
      const summaries = await readCompleteDocument.sourceSummaries(selectedSourceIds);
      if (latestSourceReadIdentity.current !== sourceReadIdentity) throw new AppError("STALE_VERSION");
      const preservedPartCount = (getValues("lines") || []).filter(line => Boolean(line?.sourceWorkOrderPartId)).length;
      let remainingLines = 1000 - preservedPartCount;
      if (summaries.reduce((sum, invoice) => sum + Math.max(1, invoice.lineCount), 0) > remainingLines) throw new AppError("PAYLOAD_TOO_LARGE");
      const freshInvoices: Awaited<ReturnType<typeof readCompleteDocument>>[] = [];
      let completeBytes = 0;
      for (const summary of summaries) {
        const document = await readCompleteDocument(summary.id, "source_import", true, remainingLines);
        if (document.invoiceVersion !== summary.invoiceVersion) throw new AppError("STALE_VERSION");
        completeBytes += new TextEncoder().encode(JSON.stringify(document)).byteLength;
        if (completeBytes > MAX_COMPLETE_INVOICE_BYTES) throw new AppError("PAYLOAD_TOO_LARGE");
        remainingLines -= Math.max(1, document.lines.length);
        freshInvoices.push(document);
      }
      if (latestSourceReadIdentity.current !== sourceReadIdentity) throw new AppError("STALE_VERSION");
      setSourceSnapshots(current => ({
        ...current,
        ...Object.fromEntries(
          freshInvoices.map((invoice: any) => [invoice.id, invoice]),
        ),
      }));
      const sourceLines = freshInvoices.flatMap((invoice: any) => {
        if ((invoice.lines || []).length === 0) {
          return [{
            type: "Other",
            desc: "Contracted service",
            qty: 1,
            sourceInvoiceLineId: null,
            sourceUnitCost: Number(
              invoice.subtotal
              ?? Math.max(Number(invoice.total || 0) - Number(invoice.salesTax || 0), 0),
            ),
          }];
        }
        return invoice.lines.map((line: any) => {
          const description = line.desc || line.description || "Contractor service";
          return {
            type: normalizeImportedStaffBillingLineType(line.type, description),
            desc: description,
            qty: Number(line.qty || 1),
            sourceInvoiceLineId: line.id || null,
            sourceUnitCost: Number(line.rate || 0),
          };
        });
      });

      const preservedPartEdits = new Map((getValues("lines") || [])
        .filter(line => line.sourceInvoiceLineId)
        .map(line => [line.sourceInvoiceLineId, line]));
      const imported = sourceLines.map((line: any) => {
        const parts = isStaffBillingPartsLine(line.type);
        const previous = parts ? preservedPartEdits.get(line.sourceInvoiceLineId) : undefined;
        const priceCorrection = previous?.priceCorrection;
        const description = retainBillingPartDescription(previous?.desc, line.desc);
        return {
          ...line,
          desc: description,
          rate: importedStaffBillingRate(
            line.type,
            line.sourceUnitCost,
            partMarkupPercent,
          ),
          markupPercent: parts ? partMarkupPercent : null,
          isTaxable: previous?.taxTreatmentManual ? Boolean(previous.isTaxable) : taxabilityForLine(line.type, description).taxable,
          taxTreatmentManual: Boolean(previous?.taxTreatmentManual),
          // Keep an explicit restore after a re-pull. Omitting this key would
          // look like an old client silently dropping a saved correction.
          ...(parts ? { priceCorrection: priceCorrection ?? null } : {}),
          ...(priceCorrection ? { priceCorrection, ...correctedPartPrice(priceCorrection) } : {}),
        };
      });
      const p1PartLines = (getValues("lines") || []).filter(
        (line: any) => Boolean(line?.sourceWorkOrderPartId),
      );
      if (p1PartLines.length + imported.length > 1000) throw new AppError("PAYLOAD_TOO_LARGE");
      replace([...p1PartLines, ...imported]);
      clearErrors("lines");
      setTimeout(() => void trigger("lines"), 0);
      fire?.(`Pulled ${imported.length} line item${imported.length === 1 ? "" : "s"}`);
    } catch (error: any) {
      fire?.(`Pull lines failed: ${safeErrorMessage(error)}`);
    } finally {
      setPullingLines(false);
    }
  };

  const submit = async (data: z.output<typeof BillingInvoiceSchema>, state: "draft" | "submitted") => {
    if (submittingRef.current) return;
    if (fields.some(field => openPriceEditors[field.id])) {
      setActionError("Apply or cancel the open part price edit before saving the invoice.");
      return;
    }
    if (!financialContextReady) {
      const message = "Wait for the current work-order version to finish loading, then try again.";
      setActionError(`Invoice was not saved. ${message}`);
      fire?.(message);
      return;
    }
    const taxableAmount = (data.lines || []).reduce(
      (sum: number, line: any) => sum + (line.isTaxable ? amount(line) : 0),
      0,
    );
    const hasManualTax = data.salesTaxOverride != null;
    const hasManualTaxRate = data.taxRateOverride != null;
    if (taxableAmount > 0 && !activeTaxRate && !hasManualTax && !hasManualTaxRate) {
      const message = `No configured sales-tax rate for ${data.taxState || "this store state"}`;
      setActionError(`Invoice was not saved. ${message}.`);
      fire?.(message);
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    const issuedSession = editorSession.current;
    const currentAttempt = () => editorSession.current === issuedSession;
    try {
      const snapshot = financialSnapshot.current?.value;
      if (!snapshot || (snapshot.workOrderId || "") !== (data.workOrderId || "")) {
        throw new Error("Refresh and reopen the invoice form. Its financial or assignment version is unavailable.");
      }
      const command = financialAttempt.current.save({
        ...data, ...snapshot, state,
        taxState: (data.taxState || "").toUpperCase(),
        taxRateOverride: !hasManualTax && !hasManualTaxRate && verifiedLocationTaxRate
          ? Number((verifiedLocationTaxRate.rate * 100).toFixed(6)) : data.taxRateOverride,
        sourceInvoiceIds: selectedSourceIds, userTypedNum: numberEdited,
      });
      const sb = supabase();
      const { data: sessionData } = await sb.auth.getSession();
      if (!currentAttempt()) return;
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Missing session");
      if (sessionData.session?.user?.id !== currentUser?.id) throw new AppError("AUTH_REQUIRED");

      const res = await apiFetch(
        isEditing
          ? `/api/billing-invoices?id=${encodeURIComponent(editingInvoice.id)}`
          : "/api/billing-invoices",
        {
        method: isEditing ? "PATCH" : "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(command),
      });

      const payload = await res.json();
      // The server may have accepted the old request. Do not let that result reset or populate another form/session.
      if (!currentAttempt()) return;
      const documentLabel = isCapitalQuote ? "Capital quote" : "Invoice";
      setActionError("");
      fire?.(`${documentLabel} #${payload.invoice?.num || data.num} ${state === "draft" ? (isEditing ? "draft updated" : "draft saved") : "ready for 7-Eleven"}`);
      // A successful save has its own parent handoff to the exact invoice
      // detail. Do not run the cancel/close callback, which intentionally
      // restores the originating work order.
      resetAfterSaveOrDiscard();
      onCreated?.(payload.invoice);
    } catch (err: unknown) {
      if (!currentAttempt()) return;
      recordStaffFinancialAttemptError(financialAttempt.current, err);
      const validationIssue = firstFinancialValidationIssue(err);
      if (validationIssue) {
        setActionError("");
        setValidationNotice(`${state === "draft" ? "Draft" : "Invoice"} was not saved. ${validationIssue.message}`);
        revealValidationIssue(validationIssue);
        fire?.(`Billing invoice validation failed: ${validationIssue.message}`);
        return;
      }
      const detail = safeErrorMessage(err);
      setValidationNotice("");
      setActionError(`${state === "draft" ? "Draft" : "Invoice"} was not saved. ${detail}`);
      fire?.(`Billing invoice ${isEditing ? "update" : "save"} failed: ${detail}`);
    } finally {
      if (currentAttempt()) { submittingRef.current = false; setSubmitting(false); }
    }
  };

  return (
    <>
      <Modal
        onClose={closeKeepingDraft}
        onRequestClose={dismissal.requestClose}
        dismissDisabled={submitting || pullingLines || hasOpenPriceEditor}
        title={isEditing
          ? `Edit ${isCapitalQuote ? "capital quote" : "invoice"} #${editingInvoice.num}`
          : isCapitalQuote
            ? "Create capital quote for 7-Eleven"
            : "Create P1 to 7-Eleven invoice"}
        width={1240}
        closeOnBackdrop={false}
      >
      {/* Outside the invoice form: calculator input/Enter cannot submit or dirty it. */}
      <div ref={onProfitCalculatorHostChange} className="mb-4 empty:hidden" />
      <form ref={formRef} onSubmit={submitValidInvoice("submitted")}>
        <fieldset disabled={submitting || pullingLines} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <div style={{ fontSize: 13, color: T.muted, marginBottom: 18 }}>
          {isCapitalQuote
            ? "Preparing or updating this quote does not upload it to 7-Eleven or confirm billing. When the job is finished, use Close out to confirm the existing bill or send it to billing."
            : isCapitalFinalInvoice
              ? "This is the final capital invoice linked to the previously submitted quote."
              : isEditing
            ? `Update this ${editingInvoice.state} invoice. Approved, paid, and QuickBooks-synced invoices stay locked.`
            : "Direction is fixed: P1 Pros bills 7-Eleven. Linking a work order is optional."}
        </div>

        <div role="status" style={{ marginTop: -10, marginBottom: 14, fontSize: 10, color: draftState === "error" ? T.danger : T.subtle }}>
          {draftState === "restored"
            ? `Restored your unsaved draft${draftSavedAt ? ` from ${new Date(draftSavedAt).toLocaleString()}` : ""}.`
            : draftState === "saved"
              ? `Draft autosaved on this device${draftSavedAt ? ` at ${new Date(draftSavedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}.`
              : draftState === "saving" ? "Saving draft recovery…" : draftState === "error"
                ? "Draft autosave is unavailable in this browser. Use Save as Draft before leaving."
                : "Changes autosave on this device as you work."}
        </div>

        <div className="billing-create-layout">
          <div style={{ minWidth: 0 }}>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, padding: "14px 16px", background: T.surfaceSoft, borderRadius: 12, border: `1px solid ${T.borderSoft}`, marginBottom: 18 }} className="billing-summary-grid">
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 4 }}>Bill to</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: T.ink }}>{SEVEN_STAFF_BILL_TO.name}</div>
            <div style={{ fontSize: 11, color: T.muted, lineHeight: 1.5 }}>{SEVEN_STAFF_BILL_TO.addr1}<br />{SEVEN_STAFF_BILL_TO.addr2}</div>
          </div>
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle, marginBottom: 4 }}>Ship to</div>
            <div style={{ fontSize: 11, color: T.muted, lineHeight: 1.5 }}>{watch("storeAddress") || "Select a WO or enter store address below"}</div>
          </div>
        </div>

        <div className="billing-form-grid" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 10, marginBottom: 16 }}>
          <label><span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Invoice #</span><input {...fieldAria("num")} aria-required="true" {...numberField} ref={input => { numberField.ref(input); numberInputRef.current = input; }} placeholder={numberPreviewError ? "Enter invoice number" : "Loading…"} title="Auto-populated, but editable until approval or QuickBooks sync. The value comes from the staff numbering configuration." style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: `1px solid ${errors.num || numberPreviewError ? T.danger : T.border}`, background: T.surface, color: T.ink, fontSize: 13 }} />{errors.num && <span id={`${formId}-num-error`} role="alert" style={{ fontSize: 11, color: T.danger }}>{errors.num.message}</span>}{!errors.num && numberPreviewError && <span style={{ display: "block", fontSize: 10, color: T.danger, marginTop: 4 }}>{numberPreviewError}. Enter a number manually or ask an owner to configure this staff series.</span>}</label>
          <label><span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Invoice date</span><input {...fieldAria("invoiceDate")} aria-required="true" type="date" {...register("invoiceDate")} style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: `1px solid ${errors.invoiceDate ? T.danger : T.border}`, background: T.surface, color: T.ink, fontSize: 13 }} />{headerError("invoiceDate")}</label>
          <label><span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Service date</span><input {...fieldAria("serviceDate")} type="date" {...register("serviceDate")} style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 13 }} />{headerError("serviceDate")}</label>
          <label><span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Due date</span><input {...fieldAria("dueDate")} type="date" {...register("dueDate")} style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 13 }} />{headerError("dueDate")}</label>
        </div>

        <div className="billing-form-grid billing-work-order-grid" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(120px, 150px) minmax(160px, 190px)", gap: 10, marginBottom: 16 }}>
          <div className="billing-work-order-search" style={{ minWidth: 0 }}>
            <span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Search work order</span>
            <input aria-label="Search work order" value={woSearch} onChange={(e: any) => setWoSearch(e.target.value)} placeholder="WO number, store, city, keyword" style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 13, marginBottom: 8 }} />
            {woSearch.trim() && (
              <div role="listbox" aria-label="Matching work orders" style={{ display: "grid", gap: 4, padding: 5, marginBottom: 8, maxHeight: 210, overflowY: "auto", border: `1px solid ${T.borderSoft}`, borderRadius: 9, background: T.surface }}>
                {workOrderOptions.length === 0 ? (
                  <div style={{ padding: "10px 9px", fontSize: 12, color: T.subtle }}>No matching work orders.</div>
                ) : workOrderOptions.slice(0, 8).map((wo: any) => (
                  <button
                    key={wo.id}
                    type="button"
                    role="option"
                    aria-selected={selectedWorkOrderId === wo.id}
                    onClick={() => {
                      requestWorkOrderSelection(wo.id);
                    }}
                    title={`${wo.id} - Store #${wo.store || "-"} - ${wo.summary || "No summary"}${isCapitalWorkOrder(wo) ? " - Capital" : ""}`}
                    style={{ width: "100%", minWidth: 0, padding: "9px 10px", border: "none", borderRadius: 7, background: selectedWorkOrderId === wo.id ? T.accentSoft : T.surface, color: T.ink, cursor: "pointer", textAlign: "left", fontFamily: "inherit", fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                  >
                    <span className="mono" style={{ color: T.accent, fontWeight: 700 }}>{wo.id}</span>
                    <CapitalWorkOrderBadge workOrder={wo} small />
                    <span style={{ color: T.muted }}> - Store #{wo.store || "-"} - {wo.summary || "No summary"}</span>
                  </button>
                ))}
              </div>
            )}
            <Sel
              aria-label="Invoice work order"
              {...fieldAria("workOrderId")}
              name={workOrderIdField.name}
              ref={workOrderIdField.ref}
              onBlur={workOrderIdField.onBlur}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => requestWorkOrderSelection(event.target.value)}
              value={selectedWorkOrderId || ""}
              style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 13 }}
            >
              <option value="">Standalone invoice</option>
              {workOrderOptions.map((wo: any) => (
                <option key={wo.id} value={wo.id}>{wo.id} - Store #{wo.store || "-"} - {wo.summary || "No summary"}{isCapitalWorkOrder(wo) ? " · Capital" : ""}</option>
              ))}
            </Sel>
            {headerError("workOrderId")}
          </div>
          <label style={{ minWidth: 0 }}><span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6, whiteSpace: "nowrap" }}>Store number</span><input {...fieldAria("storeNumber")} aria-required="true" {...register("storeNumber")} placeholder="Required" style={{ width: "100%", minWidth: 0, padding: "10px 13px", borderRadius: 10, border: `1px solid ${errors.storeNumber ? T.danger : T.border}`, background: T.surface, color: T.ink, fontSize: 13, boxSizing: "border-box" }} />{errors.storeNumber && <span id={`${formId}-storeNumber-error`} role="alert" style={{ fontSize: 11, color: T.danger }}>{errors.storeNumber.message}</span>}</label>
          <label style={{ minWidth: 0 }}>
            <span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Territory</span>
            <Sel
              value={customTerritory ? "__new__" : territory}
              onChange={(event: any) => {
                if (event.target.value === "__new__") {
                  setCustomTerritory(true);
                  setValue("territory", "", { shouldDirty: true, shouldValidate: true });
                  return;
                }
                setCustomTerritory(false);
                setValue("territory", event.target.value, {
                  shouldDirty: true,
                  shouldValidate: true,
                });
              }}
              aria-label="Invoice territory"
              data-validation-control="territory"
              aria-required="true"
              {...fieldAria("territory")}
              style={{ width: "100%", minWidth: 0, padding: "10px 13px", borderRadius: 10, border: `1px solid ${errors.territory ? T.danger : T.border}`, background: T.surface, color: T.ink, fontSize: 13 }}
            >
              <option value="">Select territory</option>
              {KNOWN_TERRITORIES.map(item => <option key={item} value={item}>{item}</option>)}
              <option value="__new__">+ Add new territory</option>
            </Sel>
            {customTerritory ? (
              <input
                {...register("territory")}
                aria-label="Custom invoice territory"
                {...fieldAria("territory")}
                placeholder="Territory name"
                style={{ width: "100%", marginTop: 6, padding: "8px 10px", borderRadius: 8, border: `1px solid ${errors.territory ? T.danger : T.border}`, background: T.surface, color: T.ink, fontSize: 12 }}
              />
            ) : (
              <input type="hidden" {...register("territory")} />
            )}
            {headerError("territory")}
          </label>
        </div>

        {sourceWorkOrderChangeNotice && (
          <div role="status" style={{ padding: "10px 12px", margin: "-4px 0 16px", borderRadius: 9, border: `1px solid ${T.warn}66`, background: T.warnSoft, color: T.ink, fontSize: 11, lineHeight: 1.5 }}>
            {sourceWorkOrderChangeNotice}
          </div>
        )}

        <label style={{ display: "block", marginBottom: 16 }}>
          <span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Tag</span>
          <Sel
            {...register("equipmentTag")}
            aria-label="Tag"
            {...fieldAria("equipmentTag")}
            style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: `1px solid ${errors.equipmentTag ? T.danger : T.border}`, background: T.surface, color: T.ink, fontSize: 13 }}
          >
            {QUICKBOOKS_EQUIPMENT_TAGS.map(tag => <option key={tag} value={tag}>{tag}</option>)}
          </Sel>
          {headerError("equipmentTag")}
          <span style={{ display: "block", fontSize: 10, color: T.subtle, marginTop: 5 }}>Auto-filled from the work order and editable before export.</span>
        </label>

        {selectedWorkOrder && (
          <div role="status" style={{ padding: "11px 14px", marginBottom: 14, borderRadius: 9, border: `1px solid ${selectedWorkOrder.priority === "p1" ? `${T.warn}55` : T.borderSoft}`, background: selectedWorkOrder.priority === "p1" ? T.warnSoft : T.surfaceSoft, color: T.ink, fontSize: 12, fontWeight: 700 }}>
            Priority: {PRIORITY[selectedWorkOrder.priority]?.label || String(selectedWorkOrder.priority || "Not set")}
            {selectedWorkOrder.priority === "p1" ? " - overtime work is approved. Review the trip summary before billing." : ""}
          </div>
        )}

        {(selectedWorkOrder?.visits || []).some(requiresVisitDurationReview) && (
          <div role="note" style={{ padding: 12, marginBottom: 14, color: T.warn }}>{VISIT_DURATION_REVIEW_MESSAGE} This time is excluded from automatic trip totals.</div>
        )}
        {selectedWorkOrder?.priority === "p1" && (
          <div style={{ border: `1px solid ${T.borderSoft}`, borderRadius: 10, padding: 14, marginBottom: 16, background: T.surface }}>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: selectedTrips.length ? 10 : 0 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: T.ink }}>Trip and overtime summary</div>
                <div style={{ fontSize: 11, color: T.muted, marginTop: 3 }}>
                  Store-local time ({selectedTimeZone}). Overtime is before 8:00 AM, after 5:00 PM, or weekends.
                </div>
              </div>
              {selectedTrips.length > 0 && (
                <div className="mono" style={{ display: "flex", gap: 12, fontSize: 11, flexWrap: "wrap" }}>
                  <span>{tripTotals.totalHours.toFixed(2)}h total</span>
                  <span style={{ color: T.muted }}>{tripTotals.regularHours.toFixed(2)}h regular</span>
                  <span style={{ color: tripTotals.overtimeHours > 0 ? T.warn : T.success, fontWeight: 700 }}>{tripTotals.overtimeHours.toFixed(2)}h OT</span>
                </div>
              )}
            </div>
            {completeVisitsQuery.isPending ? (
              <div style={{ fontSize: 12, color: T.subtle }}>Loading complete visit history...</div>
            ) : completeVisitsQuery.isError ? (
              <div style={{ fontSize: 12, color: T.danger }}>
                Complete visit history could not be loaded. Refresh before calculating trip or overtime charges.
              </div>
            ) : selectedTrips.length === 0 ? (
              <div style={{ fontSize: 12, color: T.subtle }}>No verified check-in/clock-out trips are available for automatic totals.</div>
            ) : (
              <div style={{ display: "grid", gap: 7 }}>
                {selectedTrips.map((trip: any, index: number) => (
                  <div key={trip.id || index} style={{ display: "grid", gridTemplateColumns: "48px minmax(0, 1fr) auto", gap: 10, alignItems: "center", padding: "8px 10px", borderRadius: 8, background: T.surfaceSoft, fontSize: 11 }}>
                    <strong style={{ color: T.ink }}>Trip {index + 1}</strong>
                    <span style={{ color: T.muted }}>
                      {new Date(trip.checkInAt).toLocaleString("en-US", { timeZone: selectedTimeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      {" to "}
                      {trip.checkOutAt
                        ? new Date(trip.checkOutAt).toLocaleString("en-US", { timeZone: selectedTimeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
                        : "Open"}
                    </span>
                    <span className="mono" style={{ color: trip.overtimeHours > 0 ? T.warn : T.ink, fontWeight: 700 }}>
                      {trip.regularHours.toFixed(2)}h regular / {trip.overtimeHours.toFixed(2)}h OT
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {selectedWorkOrderId && (
          <div
            data-validation-control="sourceInvoiceIds"
            tabIndex={-1}
            style={{ border: `1px solid ${T.borderSoft}`, borderRadius: 10, padding: 14, marginBottom: 16, background: T.surfaceSoft }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: T.ink }}>Contractor invoices on {selectedWorkOrderId}</div>
                <div style={{ fontSize: 11, color: T.muted, marginTop: 3 }}>Select the source invoices used to build this 7-Eleven invoice. Earlier-work and current-contractor bills can be selected together; verify each contractor and original bill.</div>
              </div>
              {selectedSourceInvoices.length > 0 && (
                <div style={{ display: "flex", alignItems: "flex-end", gap: 8, flexWrap: "wrap" }}>
                  <label>
                    <span style={{ display: "block", fontSize: 10, fontWeight: 700, color: T.subtle, marginBottom: 4 }}>Parts markup %</span>
                    <input className="numeric-readable" type="number" min="0" max="999" step="0.1" value={partsMarkup} onChange={(e: any) => setPartsMarkup(e.target.value)} style={{ width: 92, padding: "7px 9px", borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 12 }} />
                  </label>
                  <button type="button" disabled={pullingLines || hasOpenPriceEditor} onClick={() => void pullSourceLines()} className="btn-primary" style={{ padding: "8px 12px", fontSize: 11, opacity: pullingLines ? 0.7 : 1, display: "flex", alignItems: "center", gap: 6 }}>
                    {pullingLines ? <><BtnSpinner />Pulling...</> : "Pull lines + calculate"}
                  </button>
                </div>
              )}
            </div>
            {availableSourceInvoices.length === 0 ? (
              <div style={{ fontSize: 12, color: T.subtle, padding: "10px 0" }}>No submitted contractor invoices are available on this work order.</div>
            ) : (
              <div style={{ display: "grid", gap: 7 }}>
                {availableSourceInvoices.map((invoice: any) => {
                  const linkedTo = sourceOwnerById.get(invoice.id);
                  const linkedElsewhere = !!linkedTo && linkedTo.id !== editingInvoice?.id;
                  const checked = selectedSourceIds.includes(invoice.id);
                  return (
                    <div key={invoice.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 10px", borderRadius: 8, border: `1px solid ${checked ? T.accent : T.borderSoft}`, background: T.surface, opacity: linkedElsewhere ? 0.6 : 1 }}>
                      <label style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1, cursor: linkedElsewhere ? "not-allowed" : "pointer" }}>
                        <input type="checkbox" checked={checked} disabled={linkedElsewhere} onChange={() => toggleSourceInvoice(invoice.id)} />
                        <span style={{ display: "grid", gap: 4, minWidth: 0, flex: 1 }}>
                          <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <span className="mono" style={{ fontSize: 12, fontWeight: 700, color: T.accent, overflowWrap: "anywhere" }}>#{invoice.num}</span>
                            <span style={{ fontSize: 11, color: T.muted, textTransform: "capitalize" }}>{invoice.state}</span>
                            <span className="mono" style={{ marginLeft: "auto", fontSize: 12, fontWeight: 700, color: T.ink }}>{fmt(Number(invoice.total || 0))}</span>
                          </span>
                          <span style={{ fontSize: 11, color: T.muted, overflowWrap: "anywhere" }}>{invoice.contractorName?.trim() || "Contractor not recorded"}</span>
                          {invoice.manualContractorBill && <span style={{ fontSize: 10, color: T.muted }}>Staff-verified earlier-work bill</span>}
                          {linkedElsewhere && <span style={{ fontSize: 10, color: T.warn }}>Used by {linkedTo?.num}</span>}
                        </span>
                      </label>
                      <button
                        type="button"
                        className="btn-soft"
                        onClick={() => setSourcePreviewId(invoice.id)}
                        style={{ padding: "6px 9px", fontSize: 10, flexShrink: 0 }}
                      >
                        Open source
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            {selectedSourceInvoices.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8, marginTop: 12 }} className="billing-source-metrics">
                <div><div style={{ fontSize: 9, color: T.subtle, textTransform: "uppercase", fontWeight: 700 }}>Contractor cost</div><div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>{fmt(contractorCost)}</div></div>
                <div><div style={{ fontSize: 9, color: T.subtle, textTransform: "uppercase", fontWeight: 700 }}>Parts markup</div><div className="mono" style={{ fontSize: 13, fontWeight: 700, color: T.accent }}>+{fmt(partsMarkupAmount)}</div></div>
                <div><div style={{ fontSize: 9, color: T.subtle, textTransform: "uppercase", fontWeight: 700 }}>P1 subtotal</div><div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>{fmt(subtotal)}</div></div>
              </div>
            )}
          </div>
        )}

        <div className="billing-form-grid" style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr", gap: 10, marginBottom: 18 }}>
          <label><span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Store address</span><input {...fieldAria("storeAddress")} {...register("storeAddress")} style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 13 }} />{headerError("storeAddress")}</label>
          <label><span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Terms</span><Sel aria-label="Invoice payment terms" {...fieldAria("terms")} {...register("terms")} value={terms} style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 13 }}>{STAFF_BILLING_TERMS_OPTIONS.map(option => <option key={option}>{option}</option>)}{terms && !STAFF_BILLING_TERMS_OPTIONS.includes(terms) && <option value={terms}>{terms}</option>}</Sel>{headerError("terms")}</label>
          <label><span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Notes / CME</span><input {...fieldAria("cme")} {...register("cme")} style={{ width: "100%", padding: "10px 13px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 13 }} />{headerError("cme")}</label>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 8, flexWrap: "wrap" }}>
          <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.subtle }}>Line items</div>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, color: T.muted, fontSize: 11, fontWeight: 600, cursor: fields.length > 0 ? "pointer" : "default" }} title="Set every line taxable or non-taxable">
            <input
              ref={selectAllTaxableRef}
              type="checkbox"
              checked={allLinesTaxable}
              disabled={fields.length === 0}
              onChange={(event: any) => {
                fields.forEach((_: any, lineIndex: number) => {
                  setValue(
                    `lines.${lineIndex}.isTaxable` as const,
                    event.target.checked,
                    { shouldDirty: true },
                  );
                  setValue(
                    `lines.${lineIndex}.taxTreatmentManual` as const,
                    true,
                    { shouldDirty: true },
                  );
                });
              }}
              aria-label="Set all line items taxable"
            />
            <span>Set all taxable</span>
          </label>
        </div>
        <div style={{ border: `1px solid ${T.borderSoft}`, borderRadius: 12, overflow: "hidden", marginBottom: 10 }}>
          <div className="billing-line-head" style={{ display: "grid", gridTemplateColumns: "28px minmax(86px, 110px) minmax(120px, 1fr) minmax(48px, 58px) minmax(64px, 82px) minmax(58px, 74px) minmax(54px, 66px) minmax(72px, 92px)", gap: 8, padding: "10px 48px 10px 12px", background: T.surfaceSoft, fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, color: T.subtle, borderBottom: `1px solid ${T.borderSoft}` }}>
            <div /><div>Type</div><div>Description</div><div style={{ textAlign: "right" }}>Qty</div><div style={{ textAlign: "right" }}>Rate</div><div style={{ textAlign: "right" }}>Markup</div><div style={{ textAlign: "center" }}>Taxable</div>
            <div style={{ textAlign: "right" }}>Amount</div>
          </div>
          {fields.map((field, i) => {
            const line = lines[i] || field;
            const sourceUnitCost = line.sourceUnitCost == null
              ? null
              : Number(line.sourceUnitCost);
            const isP1PurchasedPart = Boolean(line.sourceWorkOrderPartId);
            const priceCorrected = Boolean(line.priceCorrection);
            const quantityConstraints = invoiceQuantityInputConstraints(line.type);
            const typeRegistration = register(`lines.${i}.type` as const);
            const descriptionRegistration = register(`lines.${i}.desc` as const);
            const taxableRegistration = register(`lines.${i}.isTaxable` as const);
            const rateRegistration = register(`lines.${i}.rate` as const, {
              valueAsNumber: true,
            });
            return (
              <div
                key={field.id}
                className="billing-line-row"
                onDragOver={(event: any) => event.preventDefault()}
                onDrop={(event: any) => {
                  event.preventDefault();
                  if (draggingLine != null && draggingLine !== i) move(draggingLine, i);
                  setDraggingLine(null);
                }}
                data-validation-control={`lines.${i}.sourceReference`}
                tabIndex={-1}
                style={{ position: "relative", display: "grid", gridTemplateColumns: "28px minmax(86px, 110px) minmax(120px, 1fr) minmax(48px, 58px) minmax(64px, 82px) minmax(58px, 74px) minmax(54px, 66px) minmax(72px, 92px)", gap: 8, padding: "10px 48px 10px 12px", borderBottom: i < fields.length - 1 ? `1px solid ${T.borderSoft}` : "none", alignItems: "start", background: draggingLine === i ? T.accentSoft : T.surface }}
              >
                <input
                  type="hidden"
                  {...register(`lines.${i}.sourceInvoiceLineId` as const, {
                    setValueAs: value =>
                      typeof value === "string" && value.trim() === "" ? null : value,
                  })}
                />
                <input
                  type="hidden"
                  {...register(`lines.${i}.sourceWorkOrderPartId` as const, {
                    setValueAs: value =>
                      typeof value === "string" && value.trim() === "" ? null : value,
                  })}
                />
                <input type="hidden" {...register(`lines.${i}.taxTreatmentManual` as const)} />
                <input
                  type="hidden"
                  {...register(`lines.${i}.sourceUnitCost` as const, {
                    setValueAs: value =>
                      value === "" || value == null ? null : Number(value),
                  })}
                />
                <button
                  type="button"
                  draggable
                  onDragStart={(event: any) => {
                    setDraggingLine(i);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", String(i));
                  }}
                  onDragEnd={() => setDraggingLine(null)}
                  title="Drag to reorder line"
                  aria-label={`Drag line ${i + 1} to reorder`}
                  style={{ width: 28, height: 34, display: "grid", placeItems: "center", padding: 0, border: "none", background: "transparent", color: T.subtle, cursor: "grab" }}
                >
                  <Ico d="M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01" size={16} color="currentColor" />
                </button>
                <Sel
                  {...typeRegistration}
                  aria-label={`Line ${i + 1} type`}
                  aria-invalid={errors.lines?.[i]?.type ? true : undefined}
                  aria-describedby={errors.lines?.[i]?.type ? `${formId}-lines-error` : undefined}
                  aria-disabled={isP1PurchasedPart || priceCorrected}
                  value={line.type}
                  onChange={(event: any) => {
                    if (isP1PurchasedPart || priceCorrected) return;
                    const nextType = normalizeStaffBillingLineType(event.target.value);
                    setValue(`lines.${i}.type` as const, nextType, {
                      shouldDirty: true,
                      shouldTouch: true,
                      shouldValidate: true,
                    });
                    setValue(
                      `lines.${i}.isTaxable` as const,
                      taxabilityForLine(nextType, line.desc).taxable,
                      { shouldDirty: true },
                    );
                    setValue(`lines.${i}.taxTreatmentManual` as const, false, {
                      shouldDirty: true,
                    });
                    if (!isStaffBillingPartsLine(nextType)) {
                      setValue(`lines.${i}.markupPercent` as const, null, {
                        shouldDirty: true,
                      });
                    }
                    if (["Labor", "OT Labor", "Travel", "Warranty"].includes(nextType)) {
                      setValue(
                        `lines.${i}.rate` as const,
                        importedStaffBillingRate(nextType, sourceUnitCost),
                        { shouldDirty: true, shouldValidate: true },
                      );
                    } else if (
                      isStaffBillingPartsLine(nextType)
                      && sourceUnitCost != null
                    ) {
                      const markup = Number(partsMarkup);
                      setValue(
                        `lines.${i}.markupPercent` as const,
                        Number.isFinite(markup) ? markup : 25,
                        { shouldDirty: true },
                      );
                      setValue(
                        `lines.${i}.rate` as const,
                        importedStaffBillingRate(
                          nextType,
                          sourceUnitCost,
                          Number.isFinite(markup) ? markup : 25,
                        ),
                        { shouldDirty: true, shouldValidate: true },
                      );
                    }
                  }}
                  style={{ padding: "8px 10px", borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface, fontSize: 12, color: T.ink }}
                >
                  {STAFF_BILLING_LINE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </Sel>
                <textarea
                  {...descriptionRegistration}
                  aria-label={`Line ${i + 1} description`}
                  aria-invalid={errors.lines?.[i]?.desc ? true : undefined}
                  aria-describedby={errors.lines?.[i]?.desc ? `${formId}-lines-error` : undefined}
                  onBlur={(event: any) => {
                    void descriptionRegistration.onBlur(event);
                    if (getValues(`lines.${i}.taxTreatmentManual` as const)) return;
                    setValue(
                      `lines.${i}.isTaxable` as const,
                      taxabilityForLine(line.type, event.target.value).taxable,
                      { shouldDirty: true },
                    );
                  }}
                  placeholder={staffBillingDescriptionPlaceholder(line.type)}
                  style={{ padding: "8px 10px", borderRadius: 8, border: `1px solid ${errors.lines?.[i]?.desc ? T.danger : T.border}`, background: T.surface, fontSize: 12, fontFamily: "inherit", color: T.ink, resize: "vertical", minHeight: 36 }}
                />
                <input
                  className="numeric-readable"
                  type="number"
                  min={quantityConstraints.min}
                  step={quantityConstraints.step}
                  inputMode="decimal"
                  title="Labor may be billed in quarter-hour increments (1.25 = 1 hour 15 minutes)."
                  {...register(`lines.${i}.qty` as const, { valueAsNumber: true })}
                  aria-label={`Line ${i + 1} quantity`}
                  aria-invalid={errors.lines?.[i]?.qty ? true : undefined}
                  aria-describedby={errors.lines?.[i]?.qty ? `${formId}-lines-error` : undefined}
                  readOnly={isP1PurchasedPart}
                  style={{ padding: "8px 10px", borderRadius: 8, border: `1px solid ${errors.lines?.[i]?.qty ? T.danger : T.border}`, background: T.surface, fontSize: 12, color: T.ink, textAlign: "right" }}
                />
                <input
                  className="numeric-readable"
                  type="number"
                  step="0.01"
                  min="0"
                  {...rateRegistration}
                  aria-label={`Line ${i + 1} rate`}
                  aria-invalid={errors.lines?.[i]?.rate ? true : undefined}
                  aria-describedby={errors.lines?.[i]?.rate ? `${formId}-lines-error` : undefined}
                  readOnly={isP1PurchasedPart || priceCorrected}
                  onChange={(event: any) => {
                    void rateRegistration.onChange(event);
                    if (!isStaffBillingPartsLine(line.type) || sourceUnitCost == null) return;
                    setValue(
                      `lines.${i}.markupPercent` as const,
                      staffBillingMarkupPercent(sourceUnitCost, event.target.value),
                      { shouldDirty: true },
                    );
                  }}
                  style={{ padding: "8px 10px", borderRadius: 8, border: `1px solid ${errors.lines?.[i]?.rate ? T.danger : T.border}`, background: T.surface, fontSize: 12, color: T.ink, textAlign: "right" }}
                />
                {!isStaffBillingPartsLine(line.type) ? (
                  <div style={{ paddingTop: 10, textAlign: "right", color: T.subtle, fontSize: 11 }}>-</div>
                ) : (
                  <label style={{ position: "relative" }}>
                    <input
                      className="numeric-readable"
                      type="number"
                      min="0"
                      max="999"
                      step="0.1"
                      value={line.markupPercent ?? ""}
                      disabled={isP1PurchasedPart || priceCorrected || (sourceUnitCost == null && !(Number(line.rate) > 0))}
                      onChange={(event: any) => {
                        const next = applyStaffBillingPartsMarkup(
                          sourceUnitCost,
                          line.rate,
                          event.target.value,
                        );
                        if (!next) return;
                        setValue(
                          `lines.${i}.sourceUnitCost` as const,
                          next.sourceUnitCost,
                          { shouldDirty: true },
                        );
                        setValue(
                          `lines.${i}.markupPercent` as const,
                          next.markupPercent,
                          { shouldDirty: true },
                        );
                        setValue(
                          `lines.${i}.rate` as const,
                          next.rate,
                          { shouldDirty: true, shouldValidate: true },
                        );
                      }}
                      aria-label={`Line ${i + 1} markup percent`}
                      title={sourceUnitCost == null ? "Enter the part cost in Rate, then set markup" : "Parts markup percentage"}
                      style={{ width: "100%", padding: "8px 20px 8px 7px", borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface, fontSize: 12, color: T.ink, textAlign: "right" }}
                    />
                    <span style={{ position: "absolute", right: 7, top: 9, color: T.subtle, fontSize: 11 }}>%</span>
                  </label>
                )}
                <label style={{ display: "flex", justifyContent: "center", paddingTop: 9 }} title="Include this line in store-state sales tax">
                  <input
                    type="checkbox"
                    {...taxableRegistration}
                    onChange={(event: any) => {
                      void taxableRegistration.onChange(event);
                      setValue(`lines.${i}.taxTreatmentManual` as const, true, {
                        shouldDirty: true,
                      });
                    }}
                    aria-label={`Line ${i + 1} taxable`}
                  />
                </label>
                <div className="mono" style={{ fontSize: 12, fontWeight: 600, color: T.ink, textAlign: "right", paddingTop: 10 }}>{fmt(Math.round(amount(line) * 100) / 100)}</div>
                {isP1PurchasedPart ? (
                  <button
                    type="button"
                    className="billing-line-remove"
                    disabled
                    title="P1-purchased parts are required on this invoice"
                    aria-label={`P1-purchased line ${i + 1} is required`}
                    style={{ position: "absolute", top: 10, right: 10, width: 30, height: 34, display: "grid", placeItems: "center", padding: 0, borderRadius: 8, border: `1px solid ${T.border}`, background: T.surfaceSoft, color: T.subtle, cursor: "not-allowed", fontSize: 18, lineHeight: 1 }}
                  >
                    ×
                  </button>
                ) : (
                  <button
                    type="button"
                    className="billing-line-remove"
                    onClick={() => remove(i)}
                    title={`Delete line ${i + 1}`}
                    aria-label={`Delete line ${i + 1}`}
                    style={{ position: "absolute", top: 10, right: 10, width: 30, height: 34, display: "grid", placeItems: "center", padding: 0, borderRadius: 8, border: `1px solid ${T.danger}33`, background: T.dangerSoft, color: T.danger, cursor: "pointer", fontSize: 18, lineHeight: 1 }}
                  >
                    ×
                  </button>
                )}
                {isStaffBillingPartsLine(line.type) && Boolean(line.sourceWorkOrderPartId || line.sourceInvoiceLineId) && (
                  <BillingPartPriceEditor recordedCost={sourceUnitCost} value={line.priceCorrection}
                    onEditingChange={open => setOpenPriceEditors(current => ({ ...current, [field.id]: open }))} onChange={correction => {
                    const price = correction ? correctedPartPrice(correction) : refreshedP1PartPrice(sourceUnitCost ?? 0);
                    setValue(`lines.${i}.priceCorrection` as const, correction, { shouldDirty: true, shouldTouch: true });
                    setValue(`lines.${i}.markupPercent` as const, price.markupPercent, { shouldDirty: true });
                    setValue(`lines.${i}.rate` as const, price.rate, { shouldDirty: true, shouldTouch: true, shouldValidate: true });
                  }} />
                )}
              </div>
            );
          })}
        </div>
        <div style={{ fontSize: 11, color: T.muted, marginBottom: 10 }}>Edit invoice wording and part numbers in the description without changing the original part record. Warranty items may be billed at $0. For a sourced part, use “Do not bill this part ($0)”; no written reason is required. Other line types require a positive rate.</div>
        {errors.lines && <div id={`${formId}-lines-error`} role="alert" style={{ fontSize: 12, color: T.danger, fontWeight: 600, marginBottom: 10 }}>{lineValidationMessage}</div>}
        <div data-validation-control="lines" tabIndex={-1} style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
          {QUICK_ADD_LINES.map(item => (
            <button
              key={item.label}
              type="button"
              onClick={() => append({
                type: item.type,
                desc: item.desc,
                qty: 1,
                rate: item.rate,
                isTaxable: taxabilityForLine(item.type, item.desc).taxable,
                taxTreatmentManual: false,
                sourceInvoiceLineId: null,
                sourceWorkOrderPartId: null,
                sourceUnitCost: null,
                markupPercent: null,
              })}
              className="btn-soft"
              style={{ padding: "7px 12px", fontSize: 11 }}
            >
              + {item.label}{item.rate == null ? "" : ` ${fmt(item.rate)}`}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, marginBottom: 18, flexWrap: "wrap", paddingTop: 10, borderTop: `1px solid ${T.borderSoft}` }}>
          {QUICK_ADD_PRESETS.map(preset => (
            <button
              key={preset.label}
              type="button"
              onClick={() => append({
                type: preset.type,
                desc: preset.label,
                qty: 1,
                rate: preset.rate,
                isTaxable: taxabilityForLine(preset.type, preset.label).taxable,
                taxTreatmentManual: false,
                sourceInvoiceLineId: null,
                sourceWorkOrderPartId: null,
                sourceUnitCost: null,
                markupPercent: null,
              })}
              className="btn-soft"
              style={{ padding: "7px 12px", fontSize: 11 }}
            >
              + {preset.label} {fmt(preset.rate)}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, marginBottom: 18, flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 360px", minWidth: 0, maxWidth: 460 }}>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
              <label>
                <span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Work state for tax</span>
                <input
                  {...register("taxState")}
                  maxLength={2}
                  placeholder="VA"
                  style={{ width: 100, padding: "8px 10px", borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 12, textTransform: "uppercase" }}
                />
              </label>
              <label>
                <span style={{ display: "block", fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Tax rate (%)</span>
                <div style={{ position: "relative", width: 120 }}>
                  <input
                    className="numeric-readable"
                    type="number"
                    min="0"
                    max="100"
                    step="0.001"
                    inputMode="decimal"
                    {...register("taxRateOverride", {
                      onChange: event => {
                        if (event.target.value !== "") {
                          setValue("salesTaxOverride", "", {
                            shouldDirty: true,
                            shouldValidate: true,
                          });
                        }
                      },
                    })}
                    placeholder={configuredTaxRate == null
                      ? "0.000"
                      : (configuredTaxRate * 100).toFixed(3)}
                    aria-label="Tax rate percentage"
                    style={{ width: "100%", padding: "8px 26px 8px 10px", borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 12 }}
                  />
                  <span aria-hidden="true" style={{ position: "absolute", right: 10, top: 8, color: T.subtle }}>%</span>
                </div>
              </label>
            </div>
            {errors.taxRateOverride && (
              <div style={{ color: T.danger, fontSize: 10, marginTop: 6 }}>
                {String(errors.taxRateOverride.message || "Enter a valid tax rate")}
              </div>
            )}
            <div style={{ fontSize: 11, color: !hasSalesTaxOverride && !hasTaxRateOverride && (taxRateLoadError || texasLocationTaxError || (taxableSubtotal > 0 && !activeTaxRate)) ? T.danger : T.subtle, marginTop: 6, maxWidth: 460 }}>
              {hasSalesTaxOverride
                ? "Manual tax amount is applied. Clear it to calculate tax from the percentage."
                : hasTaxRateOverride
                  ? `${Number(taxRateOverride).toFixed(3)}% manual rate. Tax applies only to checked lines.`
                  : texasLocationTaxError
                    ? `${texasLocationTaxError} Enter the official total rate manually to continue.`
                  : taxState === "TX" && verifiedLocationTaxRate
                    ? `${(verifiedLocationTaxRate.rate * 100).toFixed(3)}% verified for this exact address from ${verifiedLocationTaxRate.sourceName}${verifiedLocationTaxRate.sourceVersion ? ` (${verifiedLocationTaxRate.sourceVersion})` : ""}.`
                  : taxState === "TX" && taxableSubtotal > 0
                    ? "No verified exact-address Texas rate is loaded. ZIP alone is not sufficient; enter the official total rate manually."
                  : taxRateLoadError
                    ? `${taxRateLoadError} Enter a tax rate or amount manually to continue.`
                    : activeTaxRate && configuredTaxRate !== null
                      ? `${(configuredTaxRate * 100).toFixed(3)}% configured for ${taxState}. Edit the percentage when a local rate differs.`
                      : taxableSubtotal > 0
                        ? `No active tax rate configured for ${taxState || "this state"}. Enter a tax rate or amount manually.`
                        : "Check each taxable line. Building-attached service defaults to exempt; parts default taxable."}
            </div>
          </div>
          <div style={{ width: 300, background: T.surfaceSoft, borderRadius: 12, border: `1px solid ${T.borderSoft}`, padding: "14px 16px" }}>
            <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.7, textTransform: "uppercase", color: T.subtle, marginBottom: 7 }}>P1 sell totals by type</div>
            {lineTypeSummary.categories.map((category: any) => (
              <div key={category.category} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12, marginBottom: 7 }}>
                <span style={{ color: T.muted }}>{category.label}</span>
                <span className="mono" style={{ color: T.ink, fontWeight: 600 }}>{fmt(category.amount)}</span>
              </div>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, paddingTop: 9, marginBottom: 10, borderTop: `1px solid ${T.borderSoft}` }}><span style={{ color: T.muted }}>Pre-tax subtotal</span><span className="mono" style={{ color: T.ink, fontWeight: 600 }}>{fmt(Math.round(subtotal * 100) / 100)}</span></div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13, marginBottom: 10, gap: 10 }}>
              <span style={{ color: T.muted }}>Taxable subtotal</span>
              <span className="mono" style={{ color: T.ink }}>{fmt(money(taxableSubtotal))}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13, marginBottom: 10, gap: 10 }}>
              <span style={{ color: T.muted }}>Sales tax</span>
              <span className="mono" style={{ color: T.ink, fontWeight: 600 }}>{fmt(salesTax)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, marginBottom: 10, gap: 10 }}>
              <span style={{ color: T.subtle }}>Manual tax amount</span>
              <label style={{ position: "relative", width: 112 }}>
                <span aria-hidden="true" style={{ position: "absolute", left: 9, top: 7, color: T.subtle }}>$</span>
                <input
                  className="numeric-readable"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  {...register("salesTaxOverride", {
                    onChange: event => {
                      if (event.target.value !== "") {
                        setValue("taxRateOverride", "", {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                      }
                    },
                  })}
                  placeholder={rateBasedSalesTax.toFixed(2)}
                  aria-label="Manual sales tax amount"
                  style={{ width: "100%", padding: "6px 8px 6px 20px", borderRadius: 7, border: `1px solid ${T.border}`, background: T.surface, color: T.ink, fontSize: 12, textAlign: "right" }}
                />
              </label>
            </div>
            <div style={{ color: T.subtle, fontSize: 10, lineHeight: 1.4, marginTop: -4, marginBottom: 10, textAlign: "right" }}>
              {hasSalesTaxOverride
                ? "Amount override"
                : hasTaxRateOverride
                  ? `${Number(taxRateOverride).toFixed(3)}% rate override`
                  : activeTaxRate
                    ? taxState === "TX" ? "Verified exact-address rate" : `Configured ${taxState} rate`
                    : "Enter a rate or amount"}
            </div>
            {errors.salesTaxOverride && (
              <div style={{ color: T.danger, fontSize: 10, marginTop: -4, marginBottom: 10, textAlign: "right" }}>
                {String(errors.salesTaxOverride.message || "Enter a valid tax amount")}
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "8px 0 10px", borderTop: `1px solid ${T.borderSoft}` }}>
              <span style={{ color: T.muted }}>Profit margin (pre-tax)</span>
              <span className="mono" style={{ fontWeight: 700, color: actualMargin == null ? T.subtle : actualMargin >= 30 ? T.success : T.warn }}>
                {actualMargin == null ? "-" : `${actualMargin.toFixed(1)}%`}
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 10, borderTop: `1px solid ${T.border}` }}><span style={{ fontWeight: 700, color: T.ink }}>Total</span><span className="numeric-readable" style={{ fontSize: 22, color: T.ink, fontWeight: 750 }}>{fmt(Math.round(total * 100) / 100)}</span></div>
          </div>
        </div>
          </div>

          <div className="billing-activity-sidebar">
            <BillingWorkOrderActivityPanel
              currentUser={currentUser}
              workOrder={selectedWorkOrder}
            />
          </div>
        </div>

        {validationNotice && (
          <div role="alert" style={{ marginTop: 18, padding: "10px 12px", borderRadius: 9, border: `1px solid ${T.danger}55`, background: T.dangerSoft, color: T.danger, fontSize: 12, fontWeight: 700 }}>
            {validationNotice} The first invalid field has been selected.
          </div>
        )}
        {actionError && (
          <div role="alert" style={{ marginTop: 18, padding: "10px 12px", borderRadius: 9, border: `1px solid ${T.danger}55`, background: T.dangerSoft, color: T.danger, fontSize: 12, fontWeight: 700 }}>
            {actionError}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 18, justifyContent: "flex-end", flexWrap: "wrap" }}>
          {selectedWorkOrderId && !financialContextReady && financialContextState !== "error" && (
            <span role="status" style={{ alignSelf: "center", color: T.subtle, fontSize: 11 }}>
              Confirming the current work-order version…
            </span>
          )}
          {selectedWorkOrderId && financialContextState === "error" && (
            <span role="alert" style={{ alignSelf: "center", color: T.danger, fontSize: 11 }}>
              The current work-order version is unavailable.{" "}
              <button type="button" className="btn-link" onClick={() => setFinancialContextReload(value => value + 1)}>
                Try again
              </button>
            </span>
          )}
          <button type="button" onClick={discardAndClose} className="btn-soft" style={{ color: T.danger }}>Discard draft</button>
          <button type="button" onClick={closeKeepingDraft} className="btn-soft">Close</button>
          {editingInvoice?.state !== "submitted" && (
            <button type="button" disabled={submitting || hasOpenPriceEditor || !financialContextReady} onClick={submitValidInvoice("draft")} className="btn-soft" style={{ display: "flex", alignItems: "center", gap: 6, opacity: submitting || !financialContextReady ? 0.7 : 1 }}>
              {submitting ? <><BtnSpinner />Saving...</> : isEditing ? "Save Draft" : "Save as Draft"}
            </button>
          )}
          <button type="submit" disabled={submitting || hasOpenPriceEditor || !financialContextReady} className="btn-accent" style={{ display: "flex", alignItems: "center", gap: 6, opacity: submitting || !financialContextReady ? 0.7 : 1 }}>
            {submitting
              ? <><BtnSpinner />{isEditing ? "Updating..." : "Submitting..."}</>
              : isEditing
                ? isCapitalQuote ? "Update Quote" : "Update Invoice"
                : isCapitalQuote ? "Prepare Quote" : "Submit Invoice"}
          </button>
        </div>
        </fieldset>
        </form>
        <SourceContractorInvoiceDrawer
          invoiceId={sourcePreviewId}
          onClose={() => setSourcePreviewId(null)}
          fmt={fmt}
        />
      </Modal>
      {pendingWorkOrderChange && (
        <Modal
          title="Move imported lines to another work order?"
          description="Source invoice and purchased-part links are restricted to their original work order."
          closeLabel="Cancel work-order change"
          onClose={() => {
            setPendingWorkOrderChange(null);
            setWoSearch("");
          }}
          width={520}
        >
          <div style={{ color: T.ink, fontSize: 13, lineHeight: 1.55 }}>
            <p style={{ margin: "0 0 12px" }}>
              Changing from <strong>{pendingWorkOrderChange.fromWorkOrderId || "Standalone invoice"}</strong> to <strong>{pendingWorkOrderChange.workOrderId || "Standalone invoice"}</strong> cannot move contractor invoices or work-order parts between records.
            </p>
            {pendingWorkOrderChange.sourceInvoiceNumbers.length > 0 && (
              <p style={{ margin: "0 0 12px" }}>
                Selected contractor invoice{pendingWorkOrderChange.sourceInvoiceNumbers.length === 1 ? "" : "s"}: {pendingWorkOrderChange.sourceInvoiceNumbers.map((number: string) => `#${number}`).join(", ")}.
              </p>
            )}
            <p style={{ margin: "0 0 12px" }}>
              Continue to keep the displayed descriptions, quantities, and rates as manual line items and clear their source links and source-cost markup. Review every amount before saving. This does not move or close the original work order, change the contractor invoice, or mark it billed.
            </p>
            <p style={{ margin: "0 0 18px", color: T.muted }}>
              After the replacement P1 invoice is submitted, use “Billed under another work order” on the original only if that invoice covers the completed original work. That records the coverage and closes the original without changing its contractor invoice.
            </p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn-soft"
                onClick={() => {
                  setPendingWorkOrderChange(null);
                  setWoSearch("");
                }}
              >
                Keep current work order
              </button>
              <button
                type="button"
                className="btn-accent"
                onClick={() => commitWorkOrderSelection(pendingWorkOrderChange.workOrderId, true)}
              >
                Continue with manual lines
              </button>
            </div>
          </div>
        </Modal>
      )}
      {dismissal.dialog}
    </>
  );
}
