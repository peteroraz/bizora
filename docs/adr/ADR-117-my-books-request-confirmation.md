# ADR-117: My Books, Request confirmation

## Status

Accepted on 19 Dec 2026. Task MB4 of the My Books and Cooperatives plan. Builds on ADR-111 (confirmation links), ADR-112 (alerts for people) and ADR-114 (records). No migration.

## Context

ADR-111 built confirmation links: the recipient's page, one answer per link, what is recorded with it, and the sender's alert. MB4 puts a **Request confirmation** button on Money Out records, sends the link on WhatsApp, and shows the answer on the record.

## Decision

### Asking

- `POST /api/v1/books/:spaceId/entries/:entryId/confirmations` (`space.confirmations.manage`: owner, editor, contributor).
- **Only Money Out records that stand:** not cancelled, not in an archived book.
- **The link shows:** the sender's account name, the recipient's name as the sender typed it, the amount, the day, and the last 4 characters of the reference. Never account numbers.
- **Links last 1 to 30 days** (7 by default) and count towards `confirmation_links_per_month`.
- **The phone number** only opens WhatsApp on the sender's phone (`wa.me`, read with the book's currency country) and is never sent to Bukzora. Copy link works too.
- **The secret part of the link** is shown once, after `#`. Bukzora keeps only its fingerprint, so a lost link means a new one.

### One live link per record

- A new link cancels the record's link still waiting for an answer, so two answers can never disagree.
- Correcting, removing or moving a record cancels its waiting link in the same transaction, since the link no longer matches anything in the book. Answered links stay with the old record, as history.

### Show my receipt

- Off unless the sender ticks it, and only possible when the record has a receipt.
- The link then carries the record's first receipt (`confirmation_requests.evidence_id`).
- **`POST /api/v1/public/confirmations/receipt`** (token in the body, rate-limited, `no-store`) returns that one file, only while the link is pending or answered. It reads inside the link's own space (`EvidenceService.sharedFile`).
- The recipient's page shows it from memory only.

### The answer on the record

- **The record shows:** "Acknowledged by the recipient", what they said, the name they typed, when, and the evidence level ("Answered by link" or "Answered while signed in"). The sender is also alerted (ADR-112).
- **"Download the acknowledgement"** is a printable page with:
  - what the link showed and the answer;
  - whether the answer was to exactly what was shown;
  - what was recorded, with the network address partly hidden;
  - the fingerprint of what was shown;
  - the line "not a bank confirmation or proof of payment".
- The word "verified" is never used.
- **The book page** lists links still waiting for an answer (`GET /api/v1/books/:spaceId/confirmations?waiting=1`).

## Consequences

- A person can hold the recipient's own acknowledgement next to the record and its receipt.
- Group collections (CO) will use the same links for contributions, through their own module.
