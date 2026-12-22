# Additional contractor dispatch recipients (server configuration)

Set the server-only variable `CONTRACTOR_DISPATCH_EXTRA_RECIPIENTS` in the environment running the portal dispatch worker. Its value is a JSON object, not a comma-separated email list:

```json
{"dispatch@example.invalid":["coordinator@example.invalid"]}
```

Use actual authorized contractor addresses when configuring the deployment. Do not put real recipient lists in source code, public environment variables, logs or screenshots. For a local `.env.local` file, wrap the JSON in single quotes; in a hosting dashboard, paste the JSON value without surrounding shell quotes. Deploy the application change and updated configuration together. No database migration, profile email change, additional login, or role grant is required.

## Routing

- A key must match the assigned contractor's current primary email exactly after trimming and case normalization. Display names, domains, partial matches, wildcards and similar names do not match.
- Verify that the primary address belongs to the intended contractor before adding a rule. Routing follows that address; if the contractor changes its primary email, update the key as well.
- Keep the main contractor address as the key; list only additional authorized recipients in its array. The main recipient is retained automatically.
- Rules are independent. Multiple contractors can be configured in the same JSON object.
- Addresses are deduplicated case-insensitively, including the primary address and existing source-owned dispatch recipients. Existing Pro-Ops and internal owner routing is preserved; this setting does not replace it.
- Unassigned work, invoice notifications, priority-escalation emails and assignment-removal emails do not gain these additional recipients. This setting applies only to the assigned contractor's new/receiving dispatch email.
- This grants no portal access. Do not use `NOTIFY_OWNER_EMAILS` for contractor-specific contacts, and do not put multiple addresses in the profile's primary email field.

## Validation and limits

Blank/unset or `{}` leaves additional routing disabled. Each value must be an array of valid single email addresses; an empty array is allowed. The map is limited to 8,192 characters, 100 contractor keys and 10 entries per contractor. Invalid JSON, invalid addresses, wrong shapes, oversize data and conflicting case/whitespace variants of the same key fail closed. Use unique JSON keys. Errors identify only the environment variable name, never its value.

The worker validates before token/provider access or durable send preparation. A malformed setting blocks dispatch sending; existing delivery lease recovery remains active. Other notification types do not depend on this setting. Correct the configuration before using the existing known-unsent delivery recovery workflow; never blindly resend sent/unknown deliveries.

## Verification and removal

Test with synthetic contractor accounts and a fake mail transport first: a matching contractor gets the primary plus configured recipients, a different contractor gets only its existing recipients, and an unassigned work order never receives the extras. Configuration preflight reports only status/codes/variable names, not the routing map.

Removing a key (or unsetting the variable) and deploying that configuration removes the added recipients from subsequent sends. The setting is evaluated at send time: it can affect queued/unsent dispatches, but it does not resend completed dispatches or automatically email historical work orders. Existing delivery status describes the Graph send attempt; it is not a separate receipt or proof of inbox delivery for each address.
