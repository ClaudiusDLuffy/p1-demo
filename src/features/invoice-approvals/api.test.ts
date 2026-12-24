import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import type { ApprovalRecord } from "./contracts";

const actor = "10000000-0000-4000-8000-000000000001";
const invoice = "10000000-0000-4000-8000-000000000002";
const batch = "10000000-0000-4000-8000-000000000003";
function harness() {
  const filename = resolve("src/features/invoice-approvals/api.ts"); const requireHere = createRequire(import.meta.url);
  const requests: { table: string; operations: [string, ...unknown[]][]; signal: AbortSignal }[] = [];
  const clients: { url: string; key: string; options: { global: { headers: { Authorization: string } }; auth: Record<string, boolean> } }[] = [];
  let sessionId: string | null = actor; let verifiedId = actor; let verificationFailure = false;
  const authTokens: string[] = [];
  const replacements: Record<string, unknown> = {
    "../../lib/supabase/client": { supabase: () => ({ auth: {
      getSession: async () => ({ data: { session: sessionId ? { user: { id: sessionId }, access_token: "synthetic-snapshot-jwt" } : null }, error: null }),
      getUser: async (token: string) => { authTokens.push(token); return { data: { user: { id: verifiedId } }, error: verificationFailure ? {} : null }; },
    } }) },
    "../../lib/config/public": { getPublicSupabaseConfig: () => ({ url: "https://synthetic.invalid", publishableKey: "synthetic-public-key" }) },
    "@supabase/supabase-js": { createClient: (url: string, key: string, options: typeof clients[number]["options"]) => {
      clients.push({ url, key, options });
      const from = (table: string) => {
        const operations: [string, ...unknown[]][] = [];
        if (table === "$staff") operations.push(["rpc", "is_staff"]);
        const chain: Record<string, unknown> = {};
        for (const method of ["select", "eq", "in", "is", "range", "order", "lte", "retry"]) {
          chain[method] = (...args: unknown[]) => { operations.push([method, ...args]); return chain; };
        }
        chain.abortSignal = async (signal: AbortSignal) => {
          requests.push({ table, operations, signal });
          const data = table === "$staff" ? true
            : table === "invoices" ? [{ id: invoice, work_order_id: "SYNTHETIC-WO", invoice_type: "contractor", state: "approved", deleted_at: null }]
              : table === "controller_invoice_export_batches" ? [{ id: batch, created_at: "2026-12-23T18:48:44.408394Z" }]
                : table === "controller_invoice_export_items" ? [{ batch_id: batch, invoice_id: invoice }]
                  : [{ id: "10000000-0000-4000-8000-000000000004", work_order_id: "SYNTHETIC-WO", event_key: "invoice_approved",
                    event_data: { invoiceId: invoice }, created_at: "2026-12-22T12:26:02.601018Z", author_name: "Synthetic Reviewer", entered_by_role: "back_office", deleted_at: null }];
          return { data, error: null };
        };
        return chain;
      };
      return { from, rpc: (name: string) => { assert.equal(name, "is_staff"); return from("$staff"); } };
    } },
  };
  const exports: { loadInvoiceApprovals?: (actorId: string, ids: readonly string[], signal: AbortSignal, batchId?: string) => Promise<ApprovalRecord[]> } = {};
  runInNewContext(ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: (name: string) => replacements[name] ?? requireHere(name.startsWith(".") ? resolve(filename, "..", name) : name) });
  assert.ok(exports.loadInvoiceApprovals);
  return { load: exports.loadInvoiceApprovals, requests, clients, authTokens,
    session: (value: string | null) => { sessionId = value; }, verified: (value: string) => { verifiedId = value; }, failVerification: () => { verificationFailure = true; } };
}

test("browser gateway uses a pinned verified caller JWT, public key and read-only bounded RLS queries", async () => {
  const h = harness(); const signal = new AbortController().signal;
  const result = await h.load(actor, [invoice], signal, batch);
  assert.equal(result[0].approvedBy, "Synthetic Reviewer");
  assert.deepEqual(h.authTokens, ["synthetic-snapshot-jwt"]);
  assert.equal(h.clients.length, 1);
  assert.equal(h.clients[0].key, "synthetic-public-key");
  assert.equal(h.clients[0].options.global.headers.Authorization, "Bearer synthetic-snapshot-jwt");
  assert.deepEqual(JSON.parse(JSON.stringify(h.clients[0].options.auth)), { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
  assert.deepEqual(h.requests.map(row => row.table), ["$staff", "controller_invoice_export_batches", "controller_invoice_export_items", "invoices", "activities", "$staff"]);
  for (const row of h.requests) {
    assert.equal(row.signal, signal);
    assert.ok(row.operations.some(op => op[0] === "retry" && op[1] === false));
    if (row.table !== "$staff") assert.ok(row.operations.some(op => op[0] === "range"));
    assert.ok(!row.operations.some(op => ["insert", "update", "delete"].includes(op[0])));
  }
  const query = h.requests.find(row => row.table === "activities")!;
  assert.ok(query.operations.some(op => op[0] === "lte" && op[1] === "created_at" && op[2] === "2026-12-23T18:48:44.408394Z"));
  assert.ok(query.operations.some(op => op[0] === "in" && op[1] === "event_data->>invoiceId"));
  assert.ok(query.operations.some(op => op[0] === "is" && op[1] === "deleted_at" && op[2] === null));
  assert.ok(!String(query.operations.find(op => op[0] === "select")?.[1]).split(",").includes("text"));
});

for (const scenario of ["missing session", "mismatched session", "mismatched verified user", "verification failure"] as const) {
  test(`browser gateway rejects ${scenario} without constructing a data client`, async () => {
    const h = harness();
    if (scenario === "missing session") h.session(null);
    if (scenario === "mismatched session") h.session("10000000-0000-4000-8000-000000000099");
    if (scenario === "mismatched verified user") h.verified("10000000-0000-4000-8000-000000000099");
    if (scenario === "verification failure") h.failVerification();
    await assert.rejects(h.load(actor, [invoice], new AbortController().signal));
    assert.equal(h.clients.length, 0); assert.equal(h.requests.length, 0);
  });
}
