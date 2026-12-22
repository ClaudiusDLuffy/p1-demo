import process from "node:process";
import { z } from "zod";
import { ConfigurationError, readValue, type EnvironmentValues } from "../shared";

const VARIABLE = "CONTRACTOR_DISPATCH_EXTRA_RECIPIENTS";
const emailSchema = z.email().max(320);
function invalid(): never { throw new ConfigurationError("CONFIG_INVALID", "graph", [VARIABLE]); }

/** Server-only, opt-in routing. Keys are exact primary contractor emails, not
 * names, domains or patterns. Never expose the map or its values in diagnostics. */
export function getDispatchRecipientConfiguration(values: EnvironmentValues = process.env): ReadonlyMap<string, readonly string[]> {
  const raw = readValue(values, VARIABLE);
  if (!raw) return new Map();
  if (raw.length > 8192) invalid();

  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { invalid(); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) invalid();
  const entries: [string, unknown][] = Object.entries(parsed);
  if (entries.length > 100) invalid();

  const normalizeEmail = (value: unknown): string => {
    if (typeof value !== "string") return invalid();
    const email = value.trim().toLowerCase();
    if (!emailSchema.safeParse(email).success) return invalid();
    return email;
  };
  const configuration = new Map<string, readonly string[]>();
  for (const [key, value] of entries) {
    const primary = normalizeEmail(key);
    // Reject case/whitespace collisions rather than silently overwriting a rule.
    if (configuration.has(primary) || !Array.isArray(value) || value.length > 10) invalid();
    const recipients = [...new Set(value.map(normalizeEmail))].filter(email => email !== primary);
    configuration.set(primary, Object.freeze(recipients));
  }
  return configuration;
}

export function getContractorDispatchExtraRecipients(
  contractorEmail: string | null | undefined,
  values: EnvironmentValues = process.env,
): readonly string[] {
  const configuration = getDispatchRecipientConfiguration(values);
  return configuration.get(String(contractorEmail || "").trim().toLowerCase()) ?? [];
}
