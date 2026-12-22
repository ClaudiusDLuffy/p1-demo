import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { installSyntheticAppEnvironment } from "./config-test-support/syntheticAppEnvironment";
import { getDispatchRecipientConfiguration } from "./config/server/dispatchRecipients";
import { getPortalOrigin } from "./config/server/appEnvironment";
import { getNotificationOwnerEmails, requireGraphConfig } from "./config/server/graph";
import { createReceivingDispatchNotification } from "./notificationService";
import type { ReceivingDispatchWorkerSummary } from "./server/receivingDispatchWorker";

installSyntheticAppEnvironment();

function harness(email: string, rule: string, eligible = true) {
  const filename = resolve("src/lib/server/receivingDispatchWorker.ts");
  const requireHere = createRequire(import.meta.url);
  const exports: { drainReceivingDispatches?: () => Promise<ReceivingDispatchWorkerSummary> } = {};
  const id = "00000000-0000-4000-8000-000000000001";
  const environment = { NODE_ENV: "test", NEXT_PUBLIC_APP_URL: "https://portal.example.invalid",
    OUTLOOK_TENANT_ID: "synthetic", OUTLOOK_CLIENT_ID: "synthetic", OUTLOOK_CLIENT_SECRET: "synthetic-secret",
    OUTLOOK_USER_EMAIL: "mailbox@example.invalid", CONTRACTOR_DISPATCH_EXTRA_RECIPIENTS: rule };
  process.env.CONTRACTOR_DISPATCH_EXTRA_RECIPIENTS = rule;
  const events: string[] = [];
  const sent: { recipients: string[]; subject: string; body: string }[] = [];
  const outcomes: Record<string, unknown>[] = [];
  let claimed = false;
  const replacements: Record<string, unknown> = {
    "../config/server/graph": { requireGraphConfig: () => requireGraphConfig(environment), getNotificationOwnerEmails: () => getNotificationOwnerEmails(environment) },
    "../config/server/dispatchRecipients": { getDispatchRecipientConfiguration: () => getDispatchRecipientConfiguration(environment) },
    "../config/server/appEnvironment": { getPortalOrigin: () => getPortalOrigin(environment) },
    "../notificationService": { createReceivingDispatchNotification },
    "../graphClient": {
      getAccessToken: async () => { events.push("token"); return "synthetic-token"; },
      isGraphHttpError: () => false,
      sendEmail: async (_token: string, recipients: string[], subject: string, body: string) => {
        events.push("send"); sent.push({ recipients: [...recipients], subject, body });
      },
    },
    "../supabase/server": { createServerClient: () => ({ rpc: (name: string, args: Record<string, unknown>) => ({ abortSignal: async () => {
      if (name === "claim_receiving_dispatch_deliveries_v1") {
        events.push("claim"); const data = claimed ? [] : [{ id }]; claimed = true; return { data, error: null };
      }
      if (name === "prepare_receiving_dispatch_send_v1") {
        events.push("prepare");
        return { data: eligible ? { id, contractorEmail: email, contractorName: "Synthetic contractor",
          workOrder: { id: "WOT0000001", incidentId: null, storeNumber: "00001", city: null, state: "TX",
            address: "Synthetic address", priority: "p2", summary: "Synthetic issue", description: null, externalWorkOrderId: null } } : null, error: null };
      }
      assert.equal(name, "complete_receiving_dispatch_delivery_v1");
      events.push("complete"); outcomes.push(args); return { data: null, error: null };
    } }) }) },
  };
  runInNewContext(ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, AbortSignal, require: (name: string) => replacements[name] ?? requireHere(name.startsWith(".") ? resolve(filename, "..", name) : name) });
  assert.ok(exports.drainReceivingDispatches);
  return { drain: exports.drainReceivingDispatches, events, sent, outcomes };
}

test("queued receiving dispatch uses the real recipient builder with only the matching rule", async () => {
  const rule = JSON.stringify({ "dispatch@example.invalid": ["coordinator@example.invalid"] });
  for (const email of ["dispatch@example.invalid", "unrelated@example.invalid"]) {
    const h = harness(email, rule);
    const summary = await h.drain();
    assert.equal(summary.sent, 1);
    assert.deepEqual(h.events, ["claim", "token", "prepare", "send", "complete", "claim"]);
    assert.deepEqual(h.sent[0].recipients, email === "dispatch@example.invalid" ? [email, "coordinator@example.invalid"] : [email]);
    assert.equal(h.outcomes[0].p_status, "sent");
    assert.match(h.sent[0].body, /Store: #00001/);
    assert.doesNotMatch(JSON.stringify(h.outcomes), /coordinator@example|dispatch@example|synthetic-secret/);
  }
});

test("invalid dispatch configuration prevents token, prepare and send in the queued path", async () => {
  const h = harness("dispatch@example.invalid", "not-json");
  const summary = await h.drain();
  assert.equal(summary.failed, 1); assert.equal(summary.unknown, 0);
  assert.deepEqual(h.events, ["claim", "complete"]); assert.equal(h.sent.length, 0);
  assert.equal(h.outcomes[0].p_error_code, "GRAPH_CONFIG_UNAVAILABLE");
});

test("additional addresses cannot bypass authoritative assignment eligibility", async () => {
  const h = harness("dispatch@example.invalid", JSON.stringify({ "dispatch@example.invalid": ["coordinator@example.invalid"] }), false);
  const summary = await h.drain();
  assert.equal(summary.skipped, 1); assert.equal(summary.sent, 0);
  assert.equal(h.sent.length, 0); assert.equal(h.outcomes.length, 0);
  assert.deepEqual(h.events, ["claim", "token", "prepare", "claim"]);
});
