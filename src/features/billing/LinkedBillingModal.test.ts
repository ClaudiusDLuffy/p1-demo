import assert from "node:assert/strict";
import test from "node:test";
import { primitiveHarness, uiInvoke, uiNodes, uiText, type UiNode } from "../../lib/forms/primitiveComponentTestHarness";
import type { LinkedBillingCandidate } from "./linkedBillingContracts";

const candidate: LinkedBillingCandidate = { workOrderId: "SYNTHETIC-OTHER", invoiceId: "21000000-0000-4000-8000-000000000001",
  invoiceNumber: "SYNTHETIC-BILL", invoiceDate: "2026-12-01", state: "submitted", invoiceVersion: 0,
  assignmentVersion: 0, workflowCycle: 0 };
const find = (tree: unknown, predicate: (node: UiNode) => boolean) => {
  const result = uiNodes(tree).find(predicate); assert.ok(result); return result;
};
function setup(guidedCloseOut = false) {
  let writes = 0;
  const h = primitiveHarness("src/features/billing/LinkedBillingModal.tsx", {
    "../work-orders/queries": { useWorkOrderByIdQuery: () => ({ data: {
      id: "SYNTHETIC-SOURCE", status: "pending_invoice", contractorAssignmentVersion: 0, workflowCycle: 0, lifecycleVersion: 0,
    } }) },
    "@tanstack/react-query": { useQueryClient: () => ({ invalidateQueries: () => Promise.resolve() }) },
    "../../lib/forms/useUnsavedChangesGuard": { useUnsavedChangesGuard: () => ({ requestClose() {}, dialog: null }) },
    "./linkedBillingRepository": { runLinkedBillingAttempt() { writes++; throw new Error("Unexpected billing write"); } },
  });
  const render = () => h.render("LinkedBillingModal", { workOrderId: "SYNTHETIC-SOURCE", guidedCloseOut, onClose() {} });
  const select = (value: LinkedBillingCandidate | null) => uiInvoke(find(render(), node => node.props.sourceWorkOrderId === "SYNTHETIC-SOURCE"), "onSelect", value);
  const checkbox = () => find(render(), node => node.props.type === "checkbox");
  return { render, select, checkbox, writes: () => writes };
}
for (const guided of [false, true]) {
  test(`${guided ? "guided" : "normal"} closeout distinguishes optional typing from required invoice selection`, () => {
    const h = setup(guided), text = uiText(h.render());
    assert.match(text, /Typing an invoice number is optional; selecting a portal invoice is required/);
    assert.match(text, /Billing recorded only in QuickBooks or another external system uses “Billed outside the portal” instead/);
    assert.equal(h.checkbox().props.disabled, true); assert.equal(h.writes(), 0);
  });
}
test("only explicit selection enables confirmation; changing selection clears confirmation", () => {
  const h = setup(); h.select(candidate); assert.equal(h.checkbox().props.disabled, false);
  uiInvoke(h.checkbox(), "onChange", { target: { checked: true } }); assert.equal(h.checkbox().props.checked, true);
  h.select(null); assert.equal(h.checkbox().props.disabled, true); assert.equal(h.checkbox().props.checked, false);
  assert.equal(h.writes(), 0);
});
test("no selected invoice still blocks saving and explains the required search/select steps", async () => {
  const h = setup();
  await uiInvoke(find(h.render(), node => node.type === "form"), "onSubmit", { preventDefault() {} });
  assert.match(uiText(h.render()), /Select a submitted invoice: enter the other work order number/);
  assert.equal(h.checkbox().props.disabled, true); assert.equal(h.writes(), 0);
});
