import assert from "node:assert/strict";
import test from "node:test";
import { primitiveHarness, uiInvoke, uiNodes, uiText, type UiNode } from "../../lib/forms/primitiveComponentTestHarness";
import { createStaffCompletionAttempt, staffCompletionError } from "./staffFieldCompletion";

const find = (tree: unknown, predicate: (n: UiNode) => boolean) => { const n = uiNodes(tree).find(predicate); assert.ok(n); return n; };
const button = (tree: unknown, name: string) => find(tree, n => n.type === "button" && uiText(n.props.children) === name);
function setup() {
  let actor = { id: "synthetic-staff", role: "manager", active: true, staffPermissions: [] as string[] };
  const data = { workOrderId: "SYNTHETIC-WO", assignmentVersion: 1, workflowCycle: 0, lifecycleVersion: 3,
    status: "parts", functionalStatus: "Awaiting Parts", billingOnly: false, isCapital: false,
    transferPending: false, storeTimezone: "America/Chicago", storeState: "TX", openVisit: null, latestVisitAt: null };
  let query: Record<string, unknown> = { data, isFetching: false, isError: false, isPending: false };
  const calls: Record<string, unknown>[] = []; let closed = 0, continued = 0;
  let transport = async (args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> => ({ data: {
    workOrderId: data.workOrderId, operationId: args.p_operation_id, assignmentVersion: 1, workflowCycle: 0, lifecycleVersion: 4,
    applied: true, reason: "applied", activityId: "44444444-4444-4444-8444-444444444444", visitId: null,
    workOrderStatus: "completed", functionalStatus: "Completed", staffConfirmed: true, actualCompletedAt: null,
    invoiceCreated: false, billingRecorded: false, paymentRecorded: false,
  }, error: null });
  const h = primitiveHarness("src/features/work-orders/StaffFieldCompletionModal.tsx", {
    "../directory/queries": { useDirectoryActor: () => actor },
    "@tanstack/react-query": { useQuery: () => query, useQueryClient: () => ({ invalidateQueries: () => Promise.resolve() }) },
    "../../lib/forms/useUnsavedChangesGuard": { useUnsavedChangesGuard: ({ onClose }: { onClose(): void }) => ({ requestClose: onClose, dialog: null }) },
    "./staffFieldCompletion": { createStaffCompletionAttempt, staffCompletionError,
      runStaffCompletionAttempt: (attempt: ReturnType<typeof createStaffCompletionAttempt>) => attempt(async (_name, args) => { calls.push(args); return transport(args); }) },
  });
  const props = { workOrderId: data.workOrderId, onClose() { closed++; }, onContinue() { continued++; } };
  const render = () => h.render("StaffFieldCompletionModal", props);
  const submit = () => uiInvoke(find(render(), n => n.type === "form"), "onSubmit", { preventDefault() {} });
  const confirm = () => uiInvoke(find(render(), n => n.props.type === "checkbox"), "onChange", { target: { checked: true } });
  return { render, submit, confirm, calls, props, data, closed: () => closed, continued: () => continued,
    setActor(next: typeof actor) { actor = next; }, setQuery(next: Record<string, unknown>) { query = next; },
    setTransport(next: typeof transport) { transport = next; } };
}
test("staff must explicitly confirm; no required equipment/reason and no fabricated time", async () => {
  const h = setup(); await h.submit(); assert.equal(h.calls.length, 0);
  assert.match(uiText(h.render()), /verified the field work/);
  h.confirm(); await h.submit(); assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].p_completed_at, null); assert.equal(h.calls[0].p_note, "");
  assert.match(uiText(h.render()), /No invoice was created, billed or paid/);
  uiInvoke(button(h.render(), "Review close-out options"), "onClick"); assert.equal(h.continued(), 1);
});
test("loading and failed context cannot be submitted; retry remains visible", async () => {
  const h = setup(); let retried = 0;
  h.setQuery({ isPending: true, isFetching: true }); await h.submit(); assert.equal(h.calls.length, 0);
  assert.match(uiText(h.render()), /Checking current work/);
  h.setQuery({ isError: true, error: { code: "PGRST202" }, refetch() { retried++; } });
  await h.submit(); assert.equal(h.calls.length, 0);
  uiInvoke(button(h.render(), "Retry work check"), "onClick"); assert.equal(retried, 1);
  assert.match(uiText(h.render()), /not installed/);
});
test("uncertain response freezes input and retries identical request even after data refresh", async () => {
  const h = setup(); h.confirm(); h.setTransport(async () => { throw new Error("synthetic lost response"); });
  await h.submit(); assert.equal(find(h.render(), n => n.type === "fieldset").props.disabled, true);
  assert.match(uiText(h.render()), /Retry same request/);
  h.data.lifecycleVersion = 4; h.data.functionalStatus = "Completed";
  h.setTransport(async args => ({ data: { workOrderId: h.data.workOrderId, operationId: args.p_operation_id,
    assignmentVersion: 1, workflowCycle: 0, lifecycleVersion: 4, applied: false, reason: "already_applied",
    activityId: "44444444-4444-4444-8444-444444444444", visitId: null, workOrderStatus: "completed",
    functionalStatus: "Completed", staffConfirmed: true, actualCompletedAt: null,
    invoiceCreated: false, billingRecorded: false, paymentRecorded: false }, error: null }));
  await h.submit(); assert.deepEqual(h.calls[0], h.calls[1]); assert.match(uiText(h.render()), /Staff confirmation has been recorded/);
});
test("rapid repeat submission sends once; old account response cannot show success", async () => {
  const h = setup(); let finish!: (value: { data: unknown; error: unknown }) => void;
  h.confirm(); h.setTransport(() => new Promise(resolve => { finish = resolve; }));
  const saving = h.submit(); await h.submit(); assert.equal(h.calls.length, 1);
  h.setActor({ id: "other-staff", role: "manager", active: true, staffPermissions: [] }); h.render();
  finish({ data: null, error: null }); await saving;
  assert.equal(h.closed(), 0); assert.equal(h.continued(), 0);
  assert.equal(uiText(h.render()).includes("Staff confirmation has been recorded"), false);
});
for (const actor of [{ id: "inactive", role: "manager", active: false, staffPermissions: [] },
  { id: "technician", role: "contractor", active: true, staffPermissions: [] },
  { id: "va", role: "va_coordinator", active: true, staffPermissions: [] },
  { id: "controller", role: "back_office", active: true, staffPermissions: ["invoice_controller"] }]) {
  test(`restricted actor cannot render staff completion: ${actor.id}`, () => {
    const h = setup(); h.setActor(actor); assert.equal(h.render(), null); assert.equal(h.calls.length, 0);
  });
}
