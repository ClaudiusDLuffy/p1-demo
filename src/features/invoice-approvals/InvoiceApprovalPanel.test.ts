import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { partsModuleHarness, partsButton, partsElements, partsInvoke, partsVisibleText } from "../../lib/partsSmsOperatorTestHarness";
import type { ApprovalRecord } from "./contracts";

const actor = { id: "10000000-0000-4000-8000-000000000001", role: "back_office", active: true, staffPermissions: ["quickbooks_handoff"] };
const invoice = { id: "10000000-0000-4000-8000-000000000002", num: "SYNTHETIC-1", state: "approved", invoiceVersion: 3 };
const batch = "10000000-0000-4000-8000-000000000003";
type Query = { queryKey: unknown[]; queryFn: (input: { signal: AbortSignal }) => Promise<unknown>; retry: boolean; staleTime: number };
function harness() {
  let query: Query | null = null;
  let loads = 0; let refreshes = 0;
  let data: ApprovalRecord[] = [{ invoiceId: invoice.id, status: "recorded", approvedAt: "2026-12-22T12:26:02.601018Z", approvedBy: "Synthetic Reviewer" }];
  let isError = false; let isPending = false;
  const h = partsModuleHarness("src/features/invoice-approvals/InvoiceApprovalPanel.tsx", {
    "./api": { loadInvoiceApprovals: async () => { loads++; return data; } },
    "@tanstack/react-query": { useQuery: (options: Query) => {
      query = options; return { data, isError, isPending, isFetching: false, refetch: async () => { refreshes++; } };
    } },
  }, ["ApprovalRows"]);
  return { h, query: () => query!, loads: () => loads, refreshes: () => refreshes,
    state: (next: { data?: ApprovalRecord[]; isError?: boolean; isPending?: boolean }) => {
      if (next.data) data = next.data; isError = next.isError ?? false; isPending = next.isPending ?? false;
    },
    rows: (scope = [actor.id, actor.role, "quickbooks_handoff"], version = 3) => partsElements(h.call("ApprovalRows", {
      invoices: [{ ...invoice, invoiceVersion: version }], actorId: scope[0], scope, batchId: batch,
    })),
  };
}

test("staff explicitly open approval metadata; mounting or closing never dispatches a financial action", () => {
  const { h, loads, query } = harness();
  let tree = h.render({ invoices: [invoice], profile: actor });
  assert.equal(partsButton(tree, "Show P1 approval dates").props["aria-expanded"], false);
  assert.equal(loads(), 0); assert.equal(query(), null);
  partsInvoke(partsButton(tree, "Show P1 approval dates"), "onClick");
  tree = h.render({ invoices: [invoice], profile: actor });
  assert.equal(partsButton(tree, "Hide P1 approval dates").props["aria-expanded"], true);
  partsInvoke(partsButton(tree, "Hide P1 approval dates"), "onClick");
  assert.equal(partsButton(h.render({ invoices: [invoice], profile: actor }), "Show P1 approval dates").props["aria-expanded"], false);
  assert.equal(loads(), 0);
});

test("contractors, inactive/missing staff and empty selections have no approval disclosure", () => {
  for (const profile of [null, { ...actor, active: false }, { ...actor, role: "contractor" }]) {
    const { h } = harness(); assert.equal(h.render({ invoices: [invoice], profile }).length, 0);
  }
  const { h } = harness(); assert.equal(h.render({ invoices: [], profile: actor }).length, 0);
});

test("new fields explicitly show recorded UTC approval and actor without replacing invoice-date labels", () => {
  const h = harness(); const tree = h.rows(); const text = partsVisibleText(tree);
  assert.match(text, /P1 approved at \(UTC\)/); assert.match(text, /Approved by/);
  assert.match(text, /Dec 22, 2026.*12:26:02.*UTC/); assert.match(text, /Synthetic Reviewer/);
  assert.match(text, /separate from Invoice Date/); assert.match(text, /on or before staging/);
  assert.ok(tree.some(row => row.type === "time" && row.props.dateTime === "2026-12-22T12:26:02.601018Z"));
});

test("actor, permission, invoice version and batch bind the cache without previous-scope placeholders", async () => {
  const h = harness(); h.rows(); const first = JSON.stringify(h.query().queryKey);
  assert.equal(h.query().retry, false); assert.equal(h.query().staleTime, 0);
  assert.equal("placeholderData" in h.query(), false);
  assert.match(first, new RegExp(batch));
  h.rows(["10000000-0000-4000-8000-000000000099", "manager"]);
  assert.notEqual(JSON.stringify(h.query().queryKey), first);
  h.rows([actor.id, actor.role]); assert.notEqual(JSON.stringify(h.query().queryKey), first);
  h.rows(undefined, 4); assert.notEqual(JSON.stringify(h.query().queryKey), first);
  await h.query().queryFn({ signal: new AbortController().signal }); assert.equal(h.loads(), 1);
});

test("missing audit is not recorded, unreadable evidence is unavailable, and errors hide cached dates", () => {
  const h = harness();
  h.state({ data: [{ invoiceId: invoice.id, status: "not_recorded", approvedAt: null, approvedBy: null }] });
  assert.match(partsVisibleText(h.rows()), /Not recorded/);
  h.state({ data: [{ invoiceId: invoice.id, status: "unavailable", approvedAt: null, approvedBy: null }] });
  assert.match(partsVisibleText(h.rows()), /Unavailable/);
  h.state({ data: [{ invoiceId: invoice.id, status: "recorded", approvedAt: "2026-12-22T12:26:02.601018Z", approvedBy: "Synthetic Reviewer" }], isError: true });
  const failed = partsVisibleText(h.rows()); assert.match(failed, /could not be loaded/); assert.doesNotMatch(failed, /Synthetic Reviewer|Dec 22, 2026/);
  h.state({ isPending: true }); assert.match(partsVisibleText(h.rows()), /Loading P1 approval dates/);
});

test("refresh only reloads approval metadata", async () => {
  const h = harness(); await partsInvoke(partsButton(h.rows(), "Refresh approval dates"), "onClick");
  assert.equal(h.refreshes(), 1); assert.equal(h.loads(), 0);
});

test("integration is additive across list, detail and handoff history, with original invoice dates unchanged", () => {
  const list = readFileSync("src/features/invoices/InvoiceList.tsx", "utf8");
  const detail = readFileSync("src/features/invoices/InvoiceDetail.tsx", "utf8");
  const history = readFileSync("src/features/invoices/ControllerExportPanel.tsx", "utf8");
  for (const source of [list, detail, history]) assert.match(source, /<InvoiceApprovalPanel/);
  assert.match(list, /\{inv\.date\}/);
  assert.match(history, /batchId=\{batch\.id\}/);
  assert.match(history, /Confirm entered/);
  const owner = readFileSync("src/features/invoice-approvals/api.ts", "utf8");
  assert.doesNotMatch(owner, /createServerClient|SUPABASE_SECRET_KEY|\.insert\(|\.update\(|\.delete\(/);
  assert.match(owner, /\.rpc\("is_staff"\)/);
});
