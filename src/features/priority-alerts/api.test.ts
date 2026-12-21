import assert from "node:assert/strict";
import test from "node:test";
import { projectPriorityAlerts } from "./data";
import { priorityAlertsPageSchema } from "./contracts";
import { priorityAlertFixture, priorityAlertTestUser } from "./testSupport";
import { AppError } from "../../lib/errors/AppError";
import { readBoundedBody } from "../../lib/http/boundedBody";

// Isolated module wiring prevents any real session, configuration or network.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function harness() {
  const f = priorityAlertFixture(); const page = projectPriorityAlerts([f.event], [f.workOrder], f.scope);
  let session = { error: null as unknown, data: { session: { user: { id: priorityAlertTestUser }, access_token: "synthetic-session-token" } } };
  let payload: unknown = page; const requests: { path: string; options: RequestInit }[] = [];
  const filename = resolve("src/features/priority-alerts/api.ts"); const requireHere = createRequire(import.meta.url);
  const exports: { loadPriorityAlerts?: (id: string, cursor: string | null, signal: AbortSignal) => Promise<unknown> } = {};
  const replacements: Record<string, unknown> = {
    "../../lib/supabase/client": { supabase: () => ({ auth: { getSession: async () => session } }) },
    "../../lib/errors/apiFetch": { apiFetch: async (path: string, options: RequestInit) => {
      requests.push({ path, options }); return Response.json(payload);
    } },
    "./contracts": { priorityAlertsPageSchema },
    "../../lib/http/boundedBody": { readBoundedBody },
  };
  runInNewContext(ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: (name: string) => replacements[name] ?? requireHere(name.startsWith(".") ? resolve(filename, "..", name) : name) });
  assert.ok(exports.loadPriorityAlerts);
  return { page, requests, read: (id = priorityAlertTestUser, cursor: string | null = null, signal = new AbortController().signal) => exports.loadPriorityAlerts!(id, cursor, signal),
    setPayload: (value: unknown) => { payload = value; }, setSession: (value: typeof session) => { session = value; } };
}
test("client uses an authenticated no-store, cancellable request and validates the response", async () => {
  const h = harness(); const abort = new AbortController(); assert.deepEqual(await h.read(priorityAlertTestUser, null, abort.signal), h.page);
  assert.equal(h.requests[0].path, "/api/contractor-priority-alerts"); assert.equal(h.requests[0].options.cache, "no-store");
  assert.equal(h.requests[0].options.signal, abort.signal);
  assert.equal(new Headers(h.requests[0].options.headers).get("Authorization"), "Bearer synthetic-session-token");
});
test("foreign-session and cancelled reads make no request", async () => {
  const h = harness(); await assert.rejects(h.read("other-actor"), e => e instanceof AppError && e.code === "AUTH_REQUIRED");
  const abort = new AbortController(); abort.abort(); await assert.rejects(h.read(priorityAlertTestUser, null, abort.signal));
  assert.equal(h.requests.length, 0);
});
test("private extra fields, bad paging and oversized payloads cannot enter the cache", async () => {
  for (const payload of [{ ...harness().page, privateEmailBody: "synthetic-private" }, { items: [], hasMore: true, nextCursor: null },
    { items: [{ ...harness().page.items[0], sourceMessageId: "private" }], hasMore: false, nextCursor: null }, { data: "x".repeat(66_000) }]) {
    const h = harness(); h.setPayload(payload); await assert.rejects(h.read());
  }
});
