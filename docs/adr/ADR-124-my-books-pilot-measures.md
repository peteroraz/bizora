# ADR-124: My Books pilot measures in Admin

## Status

Accepted on 24 Dec 2026. Roadmap item MB6, from the My Books plan agreed in #135 (section 6.2, "What is measured"). Builds on ADR-045 (pilot measures), ADR-093 (costs), ADR-108 (the pilot switch), ADR-116 (receipt and voice reads), ADR-117 (confirmation links) and ADR-120 (AI credits). No migration.

## Context

The My Books pilot has go-on targets: people adding records in 3 of 4 weeks, receipts read with no field wrong, links answered within 3 days, and an AI cost per active person the owner agrees. Staff had no way to see any of them, nor who in the pilot needed a call. My Books AI reads were also mixed into "Bukzora itself" on the Costs page, because a book has no business.

## Decision

### A My Books tab on Pilot measures

- Pilot measures gets two tabs: **Businesses** (unchanged) and **My Books** (`/measures/my-books`).
- The tab reads `GET /api/admin/v1/pilot/measures/my-books?days=`. It needs `people.read`, not `businesses.read`, because it lists people.
- **Who is in the pilot:** everyone switched on for My Books, and anyone with a book. Someone switched off keeps their books, so they still count, marked "Switched off".
- **Records** are those people added: not the cancelling half of a correction, not the replacement, not a copy made by a move. Corrections and removals are counted on their own.
- **Counts only.** Names and emails of the people in the pilot, so staff can call them. No amounts, no book names, nothing anyone typed. A test checks that typed text never reaches the response.

### The pilot targets, as the plan defines them

| Target | How it is counted |
|---|---|
| Records in 3 of 4 weeks (≥ 50%) | The last 28 days in 7-day windows. Out of people whose first book is 4 weeks old or more, so new people don't drag it down |
| Receipts with no field wrong (≥ 95%) | See "Accuracy" below. Only readings the person saved count |
| Links answered within 3 days (≥ 40%) | Out of links made at least 3 days ago, so links still in their 3 days don't count against it |
| AI cost per active person | This month's AI credits used (what Google charges, ADR-120), divided by people who added a record or used AI this month. The owner sets the target before the pilot |

Each target shows "Met" or "Not yet". It shows neither when there is nothing to measure.

### Accuracy of AI reads

- A reading is compared with what the person saved on the record (`evidence_extractions.accepted_fields`, kept since ADR-116).
- Fields are paired with the record:
  - receipts: amount, date (in the book's time zone), direction (as the record's kind), the person on the other side, reference and narration (as the note);
  - spoken records: kind, amount, date, person, category and note.
- A field read as **sure** that the person changed, or cleared, is **wrong**. Wrong is worse than empty.
- A field read as **check** ("Please check") that the person kept is **checked and right**. This shows whether we ask too often.
- Fields left empty are neither right nor wrong.
- Text is compared trimmed and without case.

### Call today for My Books

The same idea as businesses (#134), with My Books' own reasons:
- switched on 2 days ago with no book;
- a book for 2 days with no record;
- no record for 7 days.

The longest wait comes first, and each name links to the person's page in Admin.

### Costs: My Books gets its own row

- My Books AI reads are measured with no business (detail `space_receipt` or `space_voice`, and their `_failed` forms). The Costs page now shows them as a **My Books** row instead of inside "Bukzora itself". The row links to the per-person cost on Pilot measures.
- Requests, storage and emails for My Books still count as Bukzora's own. They are small. Splitting them would need a space on every measurement, which we can add if they grow.
- The plan asked for the cost per space. It is per **person** instead, because AI credits are charged per person (ADR-120). A person with two books pays from one allowance.

### Something found on the way

- `book_entries.source` is always "typed": the app never sets it.
- How a record began is therefore counted from the saved readings, not from `source`.
- Setting `source` properly is left for a small follow-up, so this ADR adds measures without changing how records are saved.

## Consequences

- Staff can watch the pilot against its targets each day and call people who are stuck.
- Accuracy is measured only on readings someone saved. A reading abandoned because it was badly wrong doesn't count against it, so "read, not saved" is shown beside it.
- AI cost is by calendar month in Lagos. A person's credits follow their book's time zone, which differs only at the edge of a month.
- Up to 5,000 readings in a period are compared. That is far more than the pilot will have.
