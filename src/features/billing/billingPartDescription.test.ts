import assert from "node:assert/strict";
import test from "node:test";
import { retainBillingPartDescription } from "./billingPartDescription";

test("refresh preserves invoice wording, removed part numbers and temporarily empty edits", () => {
  for (const value of ["Replacement compressor", "Customer text — A&B / #2", "", " ", "x".repeat(4000)]) {
    assert.equal(retainBillingPartDescription(value, "Original purchasing part (PART-001)"), value);
  }
});
test("only an absent invoice description receives initial source wording", () => {
  for (const value of [undefined, null, 0, false]) {
    assert.equal(retainBillingPartDescription(value, "Initial source wording"), "Initial source wording");
  }
});
