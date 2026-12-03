# ADR-086: Support tools: support codes, timeline, Needs attention, emails sent

## Status

Accepted on 3 Dec 2026 (patch 1b, from the owner's request of 3 Dec). Follows ADR-085 (support inbox). Builds on ADR-036 (errors), ADR-042 (email), ADR-045 (pilot measures).

## Context

Support needs to answer four questions quickly:
- "I got an error": what was it?
- "What happened with this business?"
- Which businesses are struggling before they tell us?
- "I never got the email": was it sent, and did it arrive?

Error answers already carried a request id, and server faults already told traders its first 8 characters, but nothing kept them anywhere support could look. Emails were sent and forgotten.

## Decision

### Support codes
- Every error answer the API gives goes through one function, which also keeps it in `error_events` under its **support code**: the first 8 characters of the request id. It keeps the status, error code, the words the person saw, the method and path (no query), the business and the person.
- "Sign in again" (401) and "not found" while reading are not kept: everyday noise nobody reports.
- Writing is never awaited and never changes the answer; a failure to write is only logged.
- Kept 30 days, cleared now and then by the writes themselves (no timer: Cloud Run gives no CPU between requests).
- The app remembers the code of the last error it saw for 30 minutes (`lastErrorCode()`), so a report to support can carry it. Server faults already show the code in their message.

### Find
- Find accepts a **support code** (what went wrong, for which business and person) and a **sale or invoice number** (which business it belongs to, never the sale itself).
- Phone numbers typed the local way ("0803 555 1234") now find "+2348035551234".

### Timeline (business page)
Newest first, at most 150 items:
- signing up and finishing setup;
- the account events from the business's own audit log (staff, invitations, shop phones, shops locked or closed, storefront online or offline, imports and downloads, password resets);
- first product, first and last sale;
- Bizora's own actions on the business, with who and why;
- per day, offline changes refused and errors on our side (with the last code);
- emails to its people that could not be sent.

Never sales, amounts or customers: support looks after accounts, not books.

### Needs attention (new page)
Businesses with any of these, worst first. Sample businesses are left out.

| Reason | Rule |
| --- | --- |
| Errors on our side | 3 or more server errors in 7 days |
| Offline changes refused | 3 or more in 7 days |
| Email not sent | a failed email to one of its people in 7 days |
| Gone quiet | sold before, no sale for 3 to 30 days |
| Setup not finished | signed up 2 to 30 days ago, setup never finished |
| Invitation not accepted | pending for more than 3 days |

Each shows the owner, last activity, and a **Message the owner** link (WhatsApp, with a short opening line) when the business has a phone.

### Emails sent (person page)
- Every send is noted in `email_deliveries`:
  - who it went to, the kind and the subject;
  - sent, failed, or "test only" for the console provider;
  - the provider's id.
- Never the content. The note is never awaited, so it can't hold up a send or wait on a transaction.
- Kept 90 days.
- **Did it arrive?** asks Resend for that email's last event (delivered, bounced, marked as spam…) using the API key the API already has. It's the only call out, with a 5-second limit.

### Who can see what
Find, timeline and Needs attention: `businesses.read`. Emails: `people.read`. Both include viewers. Nothing here changes anything.

### Records
Migration 0064: `error_events`, `email_deliveries`.

## Consequences

- A trader's code leads straight to what failed; a business's story and the struggling businesses are one page each.
- `error_events` holds the words people saw and paths with record ids, for 30 days; `email_deliveries` holds email addresses, for 90 days. Both are covered by the privacy notice's support paragraph.
- When the support inbox (ADR-085) is on main, reports carry the last code automatically, and cases join the timeline.
