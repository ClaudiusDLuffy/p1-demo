import assert from "node:assert/strict";
import test from "node:test";
import { primitiveHarness, uiInvoke, uiNodes, uiText } from "../../lib/forms/primitiveComponentTestHarness";
import { priorityAlertActorAllowed, priorityAlertsKey } from "./contracts";
import { projectPriorityAlerts } from "./data";
import { priorityAlertFixture } from "./testSupport";

function setup() {
  const f = priorityAlertFixture(); let actor = { id: "synthetic", role: "contractor", active: true };
  let retries = 0; const opened: string[] = []; let older = 0; let newer = 0;
  let visible = true; let queryOptions: Record<string, unknown> = {};
  const page = projectPriorityAlerts([f.event], [f.workOrder], f.scope);
  let query: Record<string, unknown> = { data: page, isPending: false, isError: false, isFetching: false, refetch: () => { retries++; } };
  let position = { page: 1, cursor: null as string | null };
  const h = primitiveHarness("src/features/priority-alerts/ContractorPriorityAlerts.tsx", {
    "../directory/queries": { useDirectoryActor: () => actor },
    "../../lib/counts/queryKeys": { directoryActorScope: (a: unknown) => JSON.stringify(a) },
    "../../lib/realtime/browserVisibility": { usePortalVisibility: () => visible },
    "../../lib/useCursorPagination": { useCursorPagination: () => ({ position, next: () => { older++; }, previous: () => { newer++; } }) },
    "@tanstack/react-query": { useQuery: (options: Record<string, unknown>) => { queryOptions = options; return query; } },
    "./api": { loadPriorityAlerts() { throw new Error("Unexpected live transport"); } },
    "./contracts": { priorityAlertActorAllowed, priorityAlertsKey },
  });
  return { page, render: () => h.render("ContractorPriorityAlerts", { onOpen: (id: string) => opened.push(id) }),
    setQuery: (value: Record<string, unknown>) => { query = { ...query, ...value }; },
    setActor: (value: typeof actor) => { actor = value; }, setPosition: (value: typeof position) => { position = value; },
    setVisible: (value: boolean) => { visible = value; }, options: () => queryOptions,
    retries: () => retries, opened, older: () => older, newer: () => newer };
}
test("persistent notice shows change, deadlines, portal-only delivery and opens the exact authorized WO", () => {
  const h = setup(); const tree = h.render(); const text = uiText(tree);
  assert.match(text, /P3 → P1/); assert.match(text, /clock has not restarted/); assert.match(text, /not a phone push notification/);
  assert.match(text, /Response due:/); assert.match(text, /Resolution due:/);
  const open = uiNodes(tree).find(node => node.props["aria-label"] === `Open priority update for ${h.page.items[0].workOrderNumber}`); assert.ok(open);
  uiInvoke(open, "onClick"); assert.deepEqual(h.opened, [h.page.items[0].workOrderId]);
});
test("only a visible authorized portal polls; hidden and inactive scopes disable the fallback", () => {
  const h = setup(); h.render(); assert.equal(h.options().enabled, true); assert.equal(h.options().refetchInterval, 30_000);
  assert.equal(h.options().refetchIntervalInBackground, false);
  h.setVisible(false); h.render(); assert.equal(h.options().enabled, false); assert.equal(h.options().refetchInterval, false);
  h.setVisible(true); h.setActor({ id: "inactive", role: "contractor", active: false }); h.render(); assert.equal(h.options().enabled, false);
});
test("loading and failure are distinguishable; failed background refresh hides stale alerts", () => {
  const h = setup(); h.setQuery({ isPending: true }); assert.match(uiText(h.render()), /Checking priority updates/);
  h.setQuery({ isPending: false, isError: true }); const tree = h.render();
  assert.match(uiText(tree), /could not be checked/); assert.equal(uiText(tree).includes("P3 → P1"), false);
  const retry = uiNodes(tree).find(node => node.type === "button"); assert.ok(retry); uiInvoke(retry, "onClick"); assert.equal(h.retries(), 1);
});
test("staff/inactive/logged-out identities never display cached contractor notices", () => {
  const h = setup();
  for (const actor of [{ id: "staff", role: "manager", active: true }, { id: "inactive", role: "contractor", active: false }, { id: "", role: "contractor", active: true }]) {
    h.setActor(actor); assert.equal(h.render(), null);
  }
});
test("empty first page is silent; filtered historical page remains navigable", () => {
  const h = setup(); h.setQuery({ data: { items: [], hasMore: false, nextCursor: null } }); assert.equal(h.render(), null);
  h.setQuery({ data: { items: [], hasMore: true, nextCursor: "synthetic-next" } });
  let tree = h.render(); assert.match(uiText(tree), /No active P1 updates on this page/);
  const older = uiNodes(tree).find(node => uiText(node.props.children) === "Older priority alerts"); assert.ok(older); uiInvoke(older, "onClick"); assert.equal(h.older(), 1);
  h.setPosition({ page: 2, cursor: "synthetic-next" }); h.setQuery({ data: { items: [], hasMore: false, nextCursor: null } }); tree = h.render();
  const newer = uiNodes(tree).find(node => uiText(node.props.children) === "Newer priority alerts"); assert.ok(newer); uiInvoke(newer, "onClick"); assert.equal(h.newer(), 1);
});
