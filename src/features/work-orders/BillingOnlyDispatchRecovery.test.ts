import assert from "node:assert/strict";
import test from "node:test";
import { primitiveHarness, uiInvoke, uiNodes, uiText, type UiNode } from "../../lib/forms/primitiveComponentTestHarness";
import { billingDispatchBlockerMessage, billingDispatchReturnError, createBillingDispatchReturnAttempt } from "./billingDispatchReturn";

const find = (tree: unknown, predicate: (n: UiNode) => boolean) => { const n = uiNodes(tree).find(predicate); assert.ok(n); return n; };
const button = (tree: unknown, name: string) => find(tree, n => n.type === "button" && uiText(n.props.children) === name);
function setup() {
  let actor = { id: "synthetic-staff", role: "manager", active: true, staffPermissions: [] as string[] };
  const data = { workOrderId: "SYNTHETIC-BILLING-ONLY", assignmentVersion: 0, workflowCycle: 0, lifecycleVersion: 2, blocker: null };
  let query: Record<string, unknown> = { data, isFetching: false, isError: false, isPending: false };
  const calls: Record<string, unknown>[] = []; let closed = 0, invalidated = 0;
  let transport = async (args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> => ({ data: {
    applied: true, reason: "applied", workOrderId: data.workOrderId, operationId: args.p_operation_id,
    assignmentVersion: 0, workflowCycle: 0, lifecycleVersion: 3, activityId: "44444444-4444-4444-8444-444444444444",
    visitId: null, workOrderStatus: "unassigned", functionalStatus: "New", billingOnly: false, contractorId: null,
    contractorDispatched: false, invoiceCreated: false, billingRecorded: false, parts: [],
  }, error: null });
  const h = primitiveHarness("src/features/work-orders/BillingOnlyDispatchRecovery.tsx", {
    "../directory/queries": { useDirectoryActor: () => actor },
    "@tanstack/react-query": { useQuery: () => query, useQueryClient: () => ({ invalidateQueries() { invalidated++; return Promise.resolve(); } }) },
    "../../lib/forms/useUnsavedChangesGuard": { useUnsavedChangesGuard: ({ onClose }: { onClose(): void }) => ({ requestClose: onClose, dialog: null }) },
    "./billingDispatchReturn": { createBillingDispatchReturnAttempt, billingDispatchReturnError, billingDispatchBlockerMessage,
      runBillingDispatchReturnAttempt: (attempt: ReturnType<typeof createBillingDispatchReturnAttempt>) => attempt(async (_name, args) => { calls.push(args); return transport(args); }) },
  });
  const props = { workOrderId: data.workOrderId, onClose() { closed++; } };
  const render = () => h.render("ReturnBillingOnlyToDispatchModal", props);
  const submit = () => uiInvoke(find(render(), n => n.type === "form"), "onSubmit", { preventDefault() {} });
  const confirm = () => uiInvoke(find(render(), n => n.props.type === "checkbox"), "onChange", { target: { checked: true } });
  return { render, submit, confirm, calls, data, props, closed: () => closed, invalidated: () => invalidated,
    setActor(next: typeof actor) { actor = next; }, setQuery(next: Record<string, unknown>) { query = next; },
    setTransport(next: typeof transport) { transport = next; } };
}
test("confirmation required, optional note, no automatic assignment; success refreshes queues", async () => {
  const h = setup(); await h.submit(); assert.equal(h.calls.length, 0);
  assert.match(uiText(h.render()), /Confirm that this was sent to billing by mistake/);
  h.confirm(); await h.submit(); assert.equal(h.calls.length, 1); assert.equal(h.calls[0].p_note, "");
  assert.equal(h.invalidated(), 1); assert.match(uiText(h.render()), /Returned to Unassigned/);
  uiInvoke(button(h.render(), "Done"), "onClick"); assert.equal(h.closed(), 1);
});
test("loading, missing context and known eligibility failures cannot submit", async () => {
  const h = setup(); h.setQuery({ isPending: true, isFetching: true }); await h.submit(); assert.equal(h.calls.length, 0);
  assert.equal(button(h.render(), "Return to dispatch").props.disabled, true);
  h.setQuery({ data: { ...h.data, blocker: "BILLING_RETURN_FINANCIAL_HISTORY" } });
  await h.submit(); assert.equal(h.calls.length, 0); assert.match(uiText(h.render()), /including deleted records/);
});
test("failed context has a retry action without enabling the command", async () => {
  const h = setup(); let retried = 0;
  h.setQuery({ isError: true, error: { code: "PGRST202" }, refetch() { retried++; } });
  await h.submit(); assert.equal(h.calls.length, 0); assert.match(uiText(h.render()), /not installed/);
  uiInvoke(button(h.render(), "Retry eligibility check"), "onClick"); assert.equal(retried, 1);
});
test("lost response freezes inputs; retry retains the identical operation after context refresh", async () => {
  const h = setup(); h.confirm(); h.setTransport(async () => { throw new Error("synthetic lost response"); });
  await h.submit(); assert.equal(find(h.render(), n => n.type === "fieldset").props.disabled, true);
  assert.match(uiText(h.render()), /Retry same request/); h.data.lifecycleVersion++;
  h.setTransport(async args => ({ data: { applied: false, reason: "already_applied", workOrderId: h.data.workOrderId,
    operationId: args.p_operation_id, assignmentVersion: 0, workflowCycle: 0, lifecycleVersion: 3,
    activityId: "44444444-4444-4444-8444-444444444444", visitId: null, workOrderStatus: "unassigned", functionalStatus: "New",
    billingOnly: false, contractorId: null, contractorDispatched: false, invoiceCreated: false, billingRecorded: false, parts: [] }, error: null }));
  await h.submit(); assert.deepEqual(h.calls[0], h.calls[1]); assert.match(uiText(h.render()), /Returned to Unassigned/);
});
test("rapid repeat click sends once and stale-session response cannot show success", async () => {
  const h = setup(); let finish!: (value: { data: unknown; error: unknown }) => void;
  h.confirm(); h.setTransport(() => new Promise(resolve => { finish = resolve; }));
  const saving = h.submit(); await h.submit(); assert.equal(h.calls.length, 1);
  assert.equal(button(h.render(), "Returning…").props.disabled, true);
  h.setActor({ id: "other-staff", role: "manager", active: true, staffPermissions: [] }); h.render();
  finish({ data: null, error: null }); await saving;
  assert.equal(h.invalidated(), 0); assert.equal(uiText(h.render()).includes("Returned to Unassigned"), false);
});
test("uncertain request cannot be replayed from a different actor scope", async () => {
  const h = setup(); h.confirm(); h.setTransport(async () => { throw new Error("synthetic lost response"); }); await h.submit();
  h.setActor({ id: "other-staff", role: "manager", active: true, staffPermissions: [] }); await h.submit();
  assert.equal(h.calls.length, 1); assert.match(uiText(h.render()), /session changed/);
});
for (const actor of [{ id: "inactive", role: "manager", active: false, staffPermissions: [] },
  { id: "technician", role: "contractor", active: true, staffPermissions: [] },
  { id: "va", role: "va_coordinator", active: true, staffPermissions: [] },
  { id: "controller", role: "back_office", active: true, staffPermissions: ["invoice_controller"] }]) {
  test(`restricted actor cannot render recovery: ${actor.id}`, () => {
    const h = setup(); h.setActor(actor); assert.equal(h.render(), null); assert.equal(h.calls.length, 0);
  });
}
