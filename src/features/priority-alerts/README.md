# Contractor P1 priority updates

The existing trusted email intake applies priority escalations and writes an
atomic receipt in `email_priority_escalation_events`. Contractor alerts are a
read-only, sanitized projection of those saved receipts. No additional intake,
database migration, table, Realtime publication, email, or phone push is added.

## Behavior

- An existing WO upgraded by email from P2/P3/P4/P5 to P1 produces a portal
  notice. Initial P1 dispatches, unchanged priorities, lower-priority upgrades,
  stale emails and non-operational updates do not produce this notice.
- The panel appears throughout the authenticated contractor portal and links
  to the exact authorized WO, including a reassignment continuation when used.
- Notices survive reload/logout because their source is the saved database
  receipt, not browser storage or a transient toast. They are operational
  notices, not an unread inbox: there is no dismiss/acknowledge action.
- Notices stop appearing when work is completed/cancelled, no longer P1,
  archived, outside current access, or in a different workflow/company
  assignment from the saved event. A within-company technician reassignment
  follows current WO visibility; company administrators retain company scope.
- Current response/resolution deadlines are shown in device-local time.
  Existing intake preserves the original SLA anchor; an escalation does not
  restart the clock. Missing deadlines are not invented.
- Existing work-order/assignment Realtime events invalidate the actor-scoped
  query. A visible-tab-only 30-second read also covers absent work-order
  publication, missed events and disconnections. No private ledger is published.
  The normal email-intake schedule remains every three minutes; these are not
  instant mailbox or background-phone notifications.

## Authorization and paging

`GET /api/contractor-priority-alerts` verifies the bearer identity and an active
contractor profile, then resolves company scope through the existing
`get_my_contractor_scope` RPC. It accepts only a validated cursor, never a
caller-selected company or profile ID.

The service-side receipt read is company/assignment-prefiltered and bounded to
21 rows. Every returned parent is independently re-read with the user's token
and existing WO RLS, then checked against the event's workflow and assignment
versions. Only operational notice fields leave the server: no raw email,
source message ID, subject, staff-only activity text, delivery error, contact
details, pricing or credentials. Responses are `no-store` and deadline-bound.

Pages contain at most 20 notices. The keyset cursor retains the database's
microsecond timestamp and UUID tie-breaker. A page can be empty after current
authorization/lifecycle filtering and still allow continuing to older records.
Failed reads show a retry message, not a false "no alerts" result. Cache keys
include current actor/company/permission scope; stale failed results are hidden.

## Local verification

Run feature tests with:

```sh
node --import tsx --test src/features/priority-alerts/*.test.ts
```

The browser suite `tests/e2e/contractor-priority-alerts.spec.mjs` uses only the
documented disposable localhost Supabase project and synthetic accounts. It
applies the existing priority RPC without running a real mailbox or notification
drain. The fixture loader uses the existing owner-maintenance path; guards/RLS
remain enabled for application requests. It covers replay, persistence,
foreground fallback, current access, workflow changes, completion, pagination,
malformed-response recovery, and desktop/narrow layouts.

No production/staging environment or data is required or verified by these tests.
