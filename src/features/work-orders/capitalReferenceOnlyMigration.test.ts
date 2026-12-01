import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync("supabase/migrations/0188_capital_close_out_reference_only.sql", "utf8");
test("unknown capital billing dates require private transaction-bound command and immutable provenance", () => {
  assert.match(migration, /alter column billed_on drop not null/);
  assert.match(migration, /external_billing_unknown_date_provenance/);
  assert.match(migration, /g\.transaction_id=txid_current\(\)/);
  assert.match(migration, /g\.operation_id=p_operation_id/);
  assert.match(migration, /g\.operation_id=new\.operation_id/);
  assert.match(migration, /g\.command_kind='capital_close_out'/);
  assert.match(migration, /o\.result is null/);
  assert.match(migration, /billingDateNotRecorded/);
  assert.match(migration, /'public\.protect_external_billing_evidence\(\)'/);
  assert.match(migration, /<>1 then/);
  const statements = migration.replace(/\$(old|new)\$[\s\S]*?\$\1\$/g, "");
  assert.doesNotMatch(statements, /\b(?:grant|revoke)\s+(?:all|execute)|\bupdate\s+public\.|\binsert\s+into\s+public\./i);
});
test("reference-only UI neither requests nor substitutes an actual billing date", () => {
  const ui = readFileSync("src/features/work-orders/CapitalCloseOutModal.tsx", "utf8");
  assert.doesNotMatch(ui, /type="date"|setBilledOn|dateInput|new Date\(/);
  assert.match(ui, /billedOn: null/);
  assert.match(ui, /no billing date is assumed/);
});
