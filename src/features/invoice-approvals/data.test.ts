import assert from "node:assert/strict";
import test from "node:test";
import { readInvoiceApprovals, type ApprovalReadPorts } from "./data";
import { approvalDateTime, approvalTimeKey, MAX_APPROVAL_EVENT_ROWS } from "./contracts";

const uuid = (value: number) => `10000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const actorId = uuid(1); const invoiceId = uuid(2); const batchId = uuid(3);
const cutoff = "2026-12-23T18:48:44.408394+00:00";
const approvedAt = "2026-12-22T12:26:02.601018+00:00";
const parent = (id = invoiceId, state = "approved") => ({ id, work_order_id: `SYNTHETIC-${id}`, invoice_type: "contractor", state, deleted_at: null });
const event = (id = invoiceId, at = approvedAt, eventId = uuid(100)) => ({ id: eventId, work_order_id: parent(id).work_order_id,
  event_key: "invoice_approved", event_data: { invoiceId: id }, created_at: at, author_name: "Synthetic Reviewer",
  entered_by_role: "back_office", deleted_at: null });
function harness(ids = [invoiceId]) {
  const calls: { name: string; input?: unknown; signal?: AbortSignal }[] = [];
  let events = [event()]; let parents = ids.map(id => parent(id));
  const ports: ApprovalReadPorts = {
    session: async () => { calls.push({ name: "session" }); return { userId: actorId }; },
    staff: async signal => { calls.push({ name: "staff", signal }); return { data: true, error: null }; },
    invoices: async (requested, signal) => { calls.push({ name: "invoices", input: requested, signal }); return { data: parents.filter(row => requested.includes(row.id)), error: null }; },
    batch: async (id, signal) => { calls.push({ name: "batch", input: id, signal }); return { data: [{ id, created_at: cutoff }], error: null }; },
    members: async (id, requested, signal) => { calls.push({ name: "members", input: { id, requested }, signal }); return { data: requested.map(invoice_id => ({ batch_id: id, invoice_id })), error: null }; },
    events: async (input, signal) => {
      calls.push({ name: "events", input, signal });
      const selected = events.filter(row => input.invoiceIds.includes(row.event_data.invoiceId)
        && input.workOrderIds.includes(row.work_order_id) && (!input.before || approvalTimeKey(row.created_at) <= approvalTimeKey(input.before)))
        .sort((a, b) => `${approvalTimeKey(b.created_at)}:${b.id}`.localeCompare(`${approvalTimeKey(a.created_at)}:${a.id}`));
      return { data: selected.slice(input.offset, input.offset + 500), error: null };
    },
  };
  const signal = new AbortController();
  return { ports, calls, signal, setEvents: (next: typeof events) => { events = next; }, setParents: (next: typeof parents) => { parents = next; },
    read: (batch?: string, requested = ids) => readInvoiceApprovals(ports, actorId, requested, signal.signal, batch) };
}

test("recorded approval uses the activity snapshot and microseconds, not header dates or current staff names", async () => {
  const h = harness(); const result = await h.read();
  assert.deepEqual(result, [{ invoiceId, status: "recorded", approvedAt, approvedBy: "Synthetic Reviewer" }]);
  assert.deepEqual(h.calls.map(row => row.name), ["session", "staff", "invoices", "events", "staff"]);
  assert.ok(h.calls.filter(row => row.name !== "session").every(row => row.signal === h.signal.signal));
});

test("missing audit, unreadable parent, and nonapproved live parent remain distinct without date fallbacks", async () => {
  const missing = harness(); missing.setEvents([]);
  assert.equal((await missing.read())[0].status, "not_recorded");
  const hidden = harness(); hidden.setParents([]);
  assert.deepEqual(await hidden.read(), [{ invoiceId, status: "unavailable", approvedAt: null, approvedBy: null }]);
  assert.equal(hidden.calls.some(row => row.name === "events"), false);
  const submitted = harness(); submitted.setParents([parent(invoiceId, "submitted")]);
  assert.equal((await submitted.read())[0].status, "unavailable");
});

test("batch membership and exact as-of time preserve historical approvals after a later invoice change", async () => {
  const h = harness(); h.setParents([parent(invoiceId, "rejected")]);
  h.setEvents([event(invoiceId, "2026-12-24T00:00:00Z", uuid(101)), event()]);
  assert.equal((await h.read(batchId))[0].approvedAt, approvedAt);
  assert.deepEqual(h.calls.map(row => row.name), ["session", "staff", "batch", "members", "invoices", "events", "staff"]);
  const input = h.calls.find(row => row.name === "events")?.input;
  assert.deepEqual(input, { invoiceIds: [invoiceId], workOrderIds: [parent().work_order_id], before: cutoff, offset: 0 });
});

test("submillisecond ordering selects the latest true approval and includes exact-cutoff equality", async () => {
  const h = harness();
  h.setEvents([event(invoiceId, "2026-12-23T18:48:44.408393Z", uuid(103)), event(invoiceId, cutoff, uuid(102)),
    event(invoiceId, "2026-12-23T18:48:44.408395Z", uuid(104))]);
  assert.equal((await h.read(batchId))[0].approvedAt, cutoff);
  assert.equal((await h.read())[0].approvedAt, "2026-12-23T18:48:44.408395Z");
  assert.equal(approvalTimeKey("2026-12-23T12:48:44.408394-06:00"), approvalTimeKey(cutoff));
});

test("retraction to approved is supported and absent actor names are never invented", async () => {
  const h = harness(); h.setEvents([{ ...event(), event_key: "invoice_rejection_retracted", author_name: " " }]);
  assert.deepEqual((await h.read())[0], { invoiceId, status: "recorded", approvedAt, approvedBy: null });
});

test("35-item synthetic batch has exact recorded approvals without any financial operation", async () => {
  const ids = Array.from({ length: 35 }, (_, i) => uuid(i + 1000)); const h = harness(ids);
  h.setEvents(ids.map((id, i) => event(id, approvedAt, uuid(i + 2000))));
  const result = await h.read(batchId);
  assert.equal(result.length, 35); assert.ok(result.every(row => row.status === "recorded" && row.approvedBy === "Synthetic Reviewer"));
  assert.equal(h.calls.filter(row => row.name === "invoices").length, 1);
  assert.equal(h.calls.filter(row => row.name === "events").length, 1);
});

test("maximum-size batch uses bounded 100-invoice chunks rather than per-invoice queries", async () => {
  const ids = Array.from({ length: 500 }, (_, i) => uuid(i + 1000)); const h = harness(ids);
  h.setEvents(ids.map((id, i) => event(id, approvedAt, uuid(i + 2000))));
  const result = await h.read(batchId); assert.equal(result.length, 500);
  for (const name of ["members", "invoices", "events"]) assert.equal(h.calls.filter(row => row.name === name).length, 5);
});

test("audit pages continue past 500 events to find a later page's missing invoice", async () => {
  const second = uuid(4); const h = harness([invoiceId, second]);
  h.setEvents([...Array.from({ length: 500 }, (_, i) => event(invoiceId, "2026-12-23T00:00:00Z", uuid(i + 2000))), event(second)]);
  const result = await h.read(); assert.ok(result.every(row => row.status === "recorded"));
  assert.equal(h.calls.filter(row => row.name === "events").length, 2);
});

test("scan cap fails closed instead of declaring an unscanned invoice not recorded", async () => {
  const h = harness([invoiceId, uuid(4)]);
  h.setEvents(Array.from({ length: MAX_APPROVAL_EVENT_ROWS }, (_, i) => event(invoiceId, approvedAt, uuid(i + 2000))));
  await assert.rejects(h.read(), error => error instanceof Error && "code" in error && error.code === "PAYLOAD_TOO_LARGE");
});

for (const scenario of ["missing session", "wrong session", "contractor", "inactive", "malformed staff result", "authorization read failure"] as const) {
  test(`staff metadata rejects ${scenario} before invoice or activity reads`, async () => {
    const h = harness();
    if (scenario === "missing session") h.ports.session = async () => ({ userId: null });
    if (scenario === "wrong session") h.ports.session = async () => ({ userId: uuid(99) });
    if (scenario === "contractor" || scenario === "inactive") h.ports.staff = async () => ({ data: false, error: null });
    if (scenario === "malformed staff result") h.ports.staff = async () => ({ data: "true", error: null });
    if (scenario === "authorization read failure") h.ports.staff = async () => ({ data: null, error: { message: "Private authorization error" } });
    await assert.rejects(h.read()); assert.ok(!h.calls.some(row => ["invoices", "batch", "events"].includes(row.name)));
  });
}

for (const scenario of ["missing batch", "wrong batch", "wrong membership", "missing membership", "duplicate membership"] as const) {
  test(`historical metadata rejects ${scenario} before invoice or activity reads`, async () => {
    const h = harness();
    if (scenario === "missing batch") h.ports.batch = async () => ({ data: [], error: null });
    if (scenario === "wrong batch") h.ports.batch = async () => ({ data: [{ id: uuid(99), created_at: cutoff }], error: null });
    if (scenario === "wrong membership") h.ports.members = async () => ({ data: [{ batch_id: uuid(99), invoice_id: invoiceId }], error: null });
    if (scenario === "missing membership") h.ports.members = async () => ({ data: [], error: null });
    if (scenario === "duplicate membership") h.ports.members = async () => ({ data: [{ batch_id: batchId, invoice_id: invoiceId }, { batch_id: batchId, invoice_id: invoiceId }], error: null });
    await assert.rejects(h.read(batchId)); assert.ok(!h.calls.some(row => ["invoices", "events"].includes(row.name)));
  });
}

for (const scenario of ["wrong invoice", "wrong work order", "contractor actor", "invalid timestamp", "post-cutoff", "deleted", "wrong event", "duplicate event", "unsorted"] as const) {
  test(`malformed approval evidence rejects ${scenario} without returning a partial result`, async () => {
    const h = harness(); const first = event(); let selected: unknown[] = [first];
    if (scenario === "wrong invoice") selected = [{ ...first, event_data: { invoiceId: uuid(99) } }];
    if (scenario === "wrong work order") selected = [{ ...first, work_order_id: "OTHER-WO" }];
    if (scenario === "contractor actor") selected = [{ ...first, entered_by_role: "contractor" }];
    if (scenario === "invalid timestamp") selected = [{ ...first, created_at: "2026-99-99" }];
    if (scenario === "post-cutoff") selected = [{ ...first, created_at: "2026-12-24T00:00:00Z" }];
    if (scenario === "deleted") selected = [{ ...first, deleted_at: cutoff }];
    if (scenario === "wrong event") selected = [{ ...first, event_key: "invoice_submitted" }];
    if (scenario === "duplicate event") selected = [first, first];
    if (scenario === "unsorted") selected = [first, event(invoiceId, "2026-12-23T00:00:00Z", uuid(101))];
    h.ports.events = async () => ({ data: selected, error: null });
    await assert.rejects(h.read(batchId));
  });
}

test("invalid and duplicate request identities fail before session access; an empty request is inert", async () => {
  for (const ids of [["not-an-id"], [invoiceId, invoiceId.toUpperCase()], Array.from({ length: 501 }, (_, i) => uuid(i + 1000))]) {
    const h = harness(); await assert.rejects(h.read(undefined, ids)); assert.equal(h.calls.length, 0);
  }
  const h = harness(); assert.deepEqual(await h.read(undefined, []), []); assert.equal(h.calls.length, 0);
});

test("cancellation before dispatch or during an ignored abort rejects without metadata success", async () => {
  const early = harness(); early.signal.abort(); await assert.rejects(early.read()); assert.equal(early.calls.length, 0);
  const late = harness(); late.ports.events = async () => { late.signal.abort(); return { data: [event()], error: null }; };
  await assert.rejects(late.read());
});

test("provider errors cannot become no-record or leak raw messages", async () => {
  const h = harness(); h.ports.events = async () => ({ data: [], error: { message: "private provider detail" } });
  await assert.rejects(h.read(), error => error instanceof Error && !error.message.includes("private provider detail"));
});

test("staff deactivation during a read cannot return dates or masquerade as a missing audit", async () => {
  const h = harness(); let checks = 0;
  h.ports.staff = async () => ({ data: ++checks === 1, error: null });
  await assert.rejects(h.read(), error => error instanceof Error && "code" in error && error.code === "FORBIDDEN");
  assert.equal(checks, 2);
});

test("display timestamp explicitly labels UTC and never renders malformed or absent dates", () => {
  assert.match(approvalDateTime(approvedAt), /Dec 22, 2026.*12:26:02.*UTC/);
  for (const value of ["", "invalid", "2026-12-22"]) assert.equal(approvalDateTime(value), "Not recorded");
});
