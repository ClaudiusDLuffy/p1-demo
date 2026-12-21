import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { createClient } from "@supabase/supabase-js";
import { AppError } from "../../lib/errors/AppError";
import { priorityAlertFixture, priorityAlertTestUser } from "./testSupport";

function harness() {
  const f = priorityAlertFixture();
  const rows: Record<string, unknown> = { profiles: [{ id: priorityAlertTestUser, role: "contractor", active: true }],
    get_my_contractor_scope: f.scope, email_priority_escalation_events: [f.event], work_orders: [f.workOrder] };
  const requests: { path: string; method: string; query: URLSearchParams; authorization: string | null }[] = [];
  const transport: typeof fetch = async (input, init) => {
    const req = new Request(input, init); const url = new URL(req.url);
    assert.equal(url.origin, "http://127.0.0.1:9", "no real provider is reachable");
    requests.push({ path: url.pathname, method: req.method, query: url.searchParams, authorization: req.headers.get("authorization") });
    if (url.pathname === "/auth/v1/user") return Response.json({ id: priorityAlertTestUser });
    const name = url.pathname.split("/").at(-1) || "";
    assert.ok(Object.hasOwn(rows, name), name);
    return Response.json(rows[name]);
  };
  const filename = resolve("src/lib/server/contractorPriorityAlerts.ts"); const requireHere = createRequire(import.meta.url);
  const exports: { readContractorPriorityAlerts?: (request: Request) => Promise<{ items: unknown[]; hasMore: boolean; nextCursor: string | null }> } = {};
  const replacements: Record<string, unknown> = {
    "server-only": {},
    "../config/server/supabase": { getServerPublicSupabaseConfig: () => ({ url: "http://127.0.0.1:9", publishableKey: "synthetic-anon-key" }) },
    "../supabase/server": { createServerClient: ({ fetch }: { fetch: typeof transport }) => createClient("http://127.0.0.1:9", "synthetic-service-key", {
      auth: { persistSession: false, autoRefreshToken: false }, global: { fetch },
    }) },
  };
  runInNewContext(ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, AbortSignal, URL, Buffer, fetch: transport, require: (name: string) => replacements[name] ?? requireHere(name.startsWith(".") ? resolve(filename, "..", name) : name) });
  assert.ok(exports.readContractorPriorityAlerts);
  const read = (query = "", token: string | null = "synthetic-actor-token") => exports.readContractorPriorityAlerts!(
    new Request(`http://127.0.0.1:9/api/contractor-priority-alerts${query}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  return { f, rows, requests, read };
}
test("private receipts require verified contractor auth, company prefilter AND a current actor-RLS parent read", async () => {
  const h = harness(); const page = await h.read(); assert.equal(page.items.length, 1);
  const ledger = h.requests.find(r => r.path.endsWith("email_priority_escalation_events")); assert.ok(ledger);
  assert.equal(ledger.authorization, "Bearer synthetic-service-key");
  assert.equal(ledger.query.get("work_order.contractor_id"), `eq.${h.f.scope.contractorAccountId}`);
  assert.equal(ledger.query.get("work_order.assigned_technician_profile_id"), `eq.${priorityAlertTestUser}`);
  assert.equal(ledger.query.get("reported_priority"), "eq.p1"); assert.equal(ledger.query.get("outcome"), "eq.escalated");
  assert.equal(ledger.query.get("limit"), "21"); assert.equal(ledger.query.get("order"), "created_at.desc,id.desc");
  assert.doesNotMatch(ledger.query.get("select") || "", /source_subject|source_message_id|contractor_name|error_message|text|event_data/);
  const parent = h.requests.find(r => r.path.endsWith("work_orders")); assert.ok(parent);
  assert.equal(parent.authorization, "Bearer synthetic-actor-token");
  assert.equal(parent.query.get("contractor_id"), `eq.${h.f.scope.contractorAccountId}`);
  assert.ok(h.requests.every(r => r.method === "GET" || r.path.endsWith("get_my_contractor_scope")));
});
test("company administrators and standalone accounts retain existing broader scope, never client-supplied scope", async () => {
  for (const change of [{ accessLevel: "company_admin" }, { organizationId: null }]) {
    const h = harness(); h.rows.get_my_contractor_scope = { ...h.f.scope, ...change };
    assert.equal((await h.read()).items.length, 1);
    assert.equal(h.requests.find(r => r.path.endsWith("email_priority_escalation_events"))?.query.has("work_order.assigned_technician_profile_id"), false);
  }
  const h = harness(); await assert.rejects(h.read("?contractorId=other"), e => e instanceof AppError && e.code === "INVALID_REQUEST");
  assert.equal(h.requests.length, 0);
});
test("missing auth, staff, inactive, forged identity and broken company scopes cannot read private receipts", async () => {
  const missing = harness(); await assert.rejects(missing.read("", null), e => e instanceof AppError && e.code === "AUTH_REQUIRED");
  assert.equal(missing.requests.length, 0);
  for (const profile of [{ id: priorityAlertTestUser, role: "manager", active: true },
    { id: priorityAlertTestUser, role: "contractor", active: false },
    { id: "77777777-7777-4777-8777-777777777777", role: "contractor", active: true }]) {
    const h = harness(); h.rows.profiles = [profile];
    await assert.rejects(h.read(), e => e instanceof AppError && e.code === "FORBIDDEN");
    assert.equal(h.requests.some(r => r.path.endsWith("email_priority_escalation_events")), false);
  }
  const h = harness(); h.rows.get_my_contractor_scope = { ...h.f.scope, contractorAccountId: null };
  await assert.rejects(h.read(), e => e instanceof AppError && e.code === "FORBIDDEN");
  assert.equal(h.requests.some(r => r.path.endsWith("email_priority_escalation_events")), false);
});
test("current RLS revocation, reassignment, and workflow changes reject service-prefiltered candidates", async () => {
  for (const parents of [[], [{ ...priorityAlertFixture().workOrder, workflow_cycle: 2 }],
    [{ ...priorityAlertFixture().workOrder, contractor_assignment_version: 2 }],
    [{ ...priorityAlertFixture().workOrder, contractor_id: "77777777-7777-4777-8777-777777777777" }]]) {
    const h = harness(); h.rows.work_orders = parents; assert.equal((await h.read()).items.length, 0);
  }
});
test("malformed database responses fail visibly rather than claiming there are no priority updates", async () => {
  for (const [table, value] of [["email_priority_escalation_events", null], ["email_priority_escalation_events", [{ private: "invalid" }]],
    ["work_orders", null], ["work_orders", [{ private: "invalid" }]]] as const) {
    const h = harness(); h.rows[table] = value;
    await assert.rejects(h.read(), e => e instanceof AppError && e.code === "PROVIDER_UNAVAILABLE");
  }
});
test("empty authorized receipt page avoids a parent query; cursor validation precedes all database requests", async () => {
  const h = harness(); h.rows.email_priority_escalation_events = [];
  assert.deepEqual(JSON.parse(JSON.stringify(await h.read())), { items: [], hasMore: false, nextCursor: null });
  assert.equal(h.requests.some(r => r.path.endsWith("work_orders")), false);
  for (const query of ["?cursor=invalid", "?cursor=a&cursor=b", "?cursor="]) {
    const bad = harness(); await assert.rejects(bad.read(query)); assert.equal(bad.requests.length, 0);
  }
});
