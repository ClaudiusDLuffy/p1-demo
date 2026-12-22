import assert from "node:assert/strict";
import test from "node:test";
import { ConfigurationError } from "./config/shared";
import { graphDeliveryConfigurationError } from "./config/server/graph";
import { getContractorDispatchExtraRecipients, getDispatchRecipientConfiguration } from "./config/server/dispatchRecipients";

const variable = "CONTRACTOR_DISPATCH_EXTRA_RECIPIENTS";
const configured = (value: unknown) => ({ [variable]: JSON.stringify(value) });
const owner = "dispatch@example.invalid";
const extra = "coordinator@example.invalid";
const graph = { NODE_ENV: "test", NEXT_PUBLIC_APP_URL: "https://portal.example.invalid",
  OUTLOOK_TENANT_ID: "synthetic", OUTLOOK_CLIENT_ID: "synthetic", OUTLOOK_CLIENT_SECRET: "synthetic-secret",
  OUTLOOK_USER_EMAIL: "mailbox@example.invalid" };

test("unset, blank and empty maps preserve opt-in additional routing", () => {
  for (const values of [{}, { [variable]: "  " }, configured({})]) {
    assert.equal(getDispatchRecipientConfiguration(values).size, 0);
    assert.deepEqual(getContractorDispatchExtraRecipients(owner, values), []);
  }
});

test("exact primary-email rules normalize and deduplicate without crossing contractors", () => {
  const values = configured({
    " Dispatch@Example.invalid ": [extra, " COORDINATOR@EXAMPLE.INVALID ", owner],
    "other@example.invalid": ["other-extra@example.invalid"],
  });
  assert.deepEqual(getContractorDispatchExtraRecipients(" DISPATCH@example.invalid ", values), [extra]);
  assert.deepEqual(getContractorDispatchExtraRecipients("other@example.invalid", values), ["other-extra@example.invalid"]);
  for (const email of [null, undefined, "", "dispatch2@example.invalid", "dispatch@other.invalid", "xdispatch@example.invalid"]) {
    assert.deepEqual(getContractorDispatchExtraRecipients(email, values), []);
  }
});

test("empty recipient arrays and primary-only arrays do not remove the primary", () => {
  for (const value of [[], [owner, owner.toUpperCase()]]) {
    assert.deepEqual(getContractorDispatchExtraRecipients(owner, configured({ [owner]: value })), []);
  }
});

for (const [label, raw] of [
  ["invalid JSON", "{"],
  ["JSON string", JSON.stringify("dispatch@example.invalid")],
  ["null", "null"], ["array", "[]"], ["number", "1"], ["boolean", "true"],
  ["single address instead of array", JSON.stringify({ [owner]: extra })],
  ["nested object", JSON.stringify({ [owner]: { email: extra } })],
  ["null recipient array", JSON.stringify({ [owner]: null })],
  ["non-string recipient", JSON.stringify({ [owner]: [42] })],
  ["invalid primary", JSON.stringify({ "not-an-email": [extra] })],
  ["domain wildcard", JSON.stringify({ "*@example.invalid": [extra] })],
  ["invalid extra", JSON.stringify({ [owner]: ["not-an-email"] })],
  ["multiple addresses in one entry", JSON.stringify({ [owner]: [`${extra},second@example.invalid`] })],
  ["display-name entry", JSON.stringify({ [owner]: [`Coordinator <${extra}>`] })],
  ["header injection", JSON.stringify({ [owner]: ["one@example.invalid\r\nBcc: another@example.invalid"] })],
  ["prototype property", '{"__proto__":["coordinator@example.invalid"]}'],
  ["normalized primary collision", JSON.stringify({ [owner]: [extra], " DISPATCH@EXAMPLE.INVALID ": [] })],
] as const) {
  test(`extra recipient configuration rejects ${label} with value-free errors`, () => {
    assert.throws(() => getDispatchRecipientConfiguration({ [variable]: raw }), error => {
      assert.ok(error instanceof ConfigurationError);
      assert.equal(error.code, "CONFIG_INVALID");
      assert.deepEqual(error.variableNames, [variable]);
      assert.doesNotMatch(`${error.message} ${JSON.stringify(error)}`, /dispatch@example|coordinator@example|Bcc|not-an-email|synthetic-secret/);
      return true;
    });
  });
}

test("configuration enforces character, address, contractor and per-contractor bounds", () => {
  const addresses = Array.from({ length: 11 }, (_, index) => `extra${index}@example.invalid`);
  assert.equal(getContractorDispatchExtraRecipients(owner, configured({ [owner]: addresses.slice(0, 10) })).length, 10);
  assert.throws(() => getDispatchRecipientConfiguration(configured({ [owner]: addresses })), ConfigurationError);
  assert.throws(() => getDispatchRecipientConfiguration({ [variable]: `{${" ".repeat(8192)}}` }), ConfigurationError);
  assert.throws(() => getDispatchRecipientConfiguration(configured({ [owner]: [`${"x".repeat(321)}@example.invalid`] })), ConfigurationError);
  const rules = Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`c${index}@e.invalid`, []]));
  assert.throws(() => getDispatchRecipientConfiguration(configured(rules)), ConfigurationError);
  delete rules["c100@e.invalid"];
  assert.equal(getDispatchRecipientConfiguration(configured(rules)).size, 100);
});

test("recipient configuration is re-evaluated and removal does not retain stale extras", () => {
  const values = configured({ [owner]: [extra] });
  assert.deepEqual(getContractorDispatchExtraRecipients(owner, values), [extra]);
  values[variable] = "{}";
  assert.deepEqual(getContractorDispatchExtraRecipients(owner, values), []);
});

test("dispatch preflight rejects bad routing while unrelated Graph notifications remain independent", () => {
  const values = { ...graph, [variable]: "not-json" };
  assert.equal(graphDeliveryConfigurationError(values), null);
  assert.equal(graphDeliveryConfigurationError(values, { includeOwnerRecipients: true }), null);
  const error = graphDeliveryConfigurationError(values, { includeDispatchRecipients: true });
  assert.ok(error instanceof ConfigurationError);
  assert.equal(error.code, "CONFIG_INVALID");
  assert.deepEqual(error.variableNames, [variable]);
  assert.equal(graphDeliveryConfigurationError({ ...graph, ...configured({ [owner]: [extra] }) }, { includeDispatchRecipients: true }), null);
});

test("reading dispatch routing never touches other provider or credential values", () => {
  const values = Object.defineProperty(configured({ [owner]: [extra] }), "OUTLOOK_CLIENT_SECRET", {
    get: () => { throw new Error("Unexpected credential read"); },
  });
  assert.deepEqual(getContractorDispatchExtraRecipients(owner, values), [extra]);
});
