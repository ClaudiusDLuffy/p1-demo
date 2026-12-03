/** Customer-facing invoice wording is independent of the purchasing record.
 * Keep even a temporarily empty edit: normal form validation, not source
 * refresh, decides whether the description is ready to save.
 */
export function retainBillingPartDescription(current: unknown, sourceDescription: string): string {
  return typeof current === "string" ? current : sourceDescription;
}
