# Contractor capital review requests

Release: 2.6.0. Requires migration 0189 and the matching application release.
This is a draft for use after deployment is verified; local verification is not a live release.

## Message Gus can forward

Hi everyone, if you think a job needs equipment replacement or capital work, open the assigned work order in P1 and select **Request capital review** in the Capital review section near the top. This is available in both full and simplified details.

Explain what you found and why capital work may be needed. Add any supporting photos to the job’s existing Photos section, then send the request. P1 staff will receive an alert in the portal and review it. You can reopen the job to see whether the request is pending, approved or declined, along with any review note.

Sending a request does not approve extra work or replacement. Continue following your current instructions until P1 confirms the next steps. If P1 approves the request, the job moves into the existing capital/quote process; its normal approvals still apply.

## Staff steps

1. Open **Review capital requests** in the alert banner, or go to **My Work** and the Capital review requests section.
2. Open the job to review the request, history and supporting photos.
3. Choose **Review for capital** to confirm **Approve and flag capital**, or **Decline with reason** to send an explanation. The decision and actor are recorded.

Opening a job does not clear the alert. It remains pending until a decision is recorded. These are portal-only alerts, not email, SMS or 7-Eleven submissions.

## Safeguards and boundaries

- Only an active contractor with current work-order access can request a review. Company technicians remain limited by their existing assignment/team permissions.
- One pending request per assignment/work cycle; safe retries reuse the same request. A decline permits a later request with new findings.
- Only operational P1 staff can approve/decline; invoice controllers and VA coordinators cannot.
- Requests and declines do not change the work order, assignment, visits, invoices or job notes. Approval uses the existing guarded staff capital action, preserving its existing workflow rules.
- A changed assignment or work cycle blocks approval of the old request. Staff can decline it with an explanation; it is not silently removed.
- Closed, already-capital, unassigned and billing-only jobs cannot create new requests. Requests do not complete a visit or authorize additional work.
- Photos stay on the job under their existing access rules. They are not automatically copied or attached to the request.
- Recent job history shows up to 10 requests, pending first; the staff queue uses bounded 20-item pages.

## Release verification

Install migration 0189 through the approved release process, deploy the matching app, then verify with an authorized non-production account that a request appears in My Work, a decline is visible to the contractor, and an approval enters the capital/quote workflow. Do not tell contractors the feature is live based on localhost testing alone.
