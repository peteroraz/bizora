# ADR-114: My Books, part 2: records

## Status

Accepted on 17 Dec 2026. Task MB2 of the My Books and Cooperatives plan. Builds on ADR-107 (spaces) and ADR-113 (books). Migration 0083. Saving records with no network is MB2b.

## Context

A book now holds money: money in and out, expenses, lending and borrowing, and paying back. People make mistakes, so they must be able to put a record right. The plan's rule is that a record is never edited: a correction cancels the old record and adds the right one, and both stay in the history.

## Decision

### One table, never changed

- **`book_entries`:**
  - `kind`: `in`, `out`, `lend`, `borrow`, `repay_in` or `repay_out`;
  - `amount_minor` (bigint) and the book's currency;
  - when it happened, a person, a category, a note, a reference and, for lending, a due date;
  - `settles_entry_id`: the lend or borrow that a paying-back record settles.
- A database trigger refuses `UPDATE` and `DELETE`. Row-level security keeps each book's records in that book (ADR-107).
- An expense is money out with a spending category; there is no separate kind.

### Correcting, removing and moving add records

- **Cancelling record:** a copy of the old record with `reverses_entry_id` pointing at it. A record is cancelled at most once (unique index).
- **Live records:** a record that neither cancels another nor has been cancelled. Totals and what is owed count live records only, so a cancelled pair never counts.
- **Correct:** a cancelling record plus the corrected record, which points back with `replaces_entry_id`. The screen shows "Corrected: was ₦2,500.00".
- **Remove:** a cancelling record only.
- **Move:** for money in and out only, to another book of the person's in the same currency. In one transaction, the record is cancelled in this book (`moved_to_*`) and added to the other (`moved_from_*`), each under its own book's row-level security. The person is found or added by name in the other book, and the category is matched by name when the other book has one.
- **Lending with money paid back on it** can't be cancelled until the paying back is (`HAS_REPAYMENTS`).

### Sent twice, saved once

- Every record's id is made on the phone. Sending the same record again returns the first one (`replayed: true`); a different record with that id is refused (409).
- An id used in another book can't be seen from this one, so the database's own primary key gives the final refusal.
- Correcting, removing and moving also take ids from the phone, so a retry does nothing twice.

### Who can do what

- **Add records:** `book.record` (owner, editor, contributor).
- **Correct or remove any record, and move records:** the new `book.correct` permission (owner and editor). Moving also needs `book.correct` in the other book.
- **Contributors** correct or remove only their own records, on the day they added them, in the book's time zone.
- **Archived books:** no records can be added or changed (`BOOK_ARCHIVED`).

### Totals (worked out each time, never stored)

- Money in, money out and the difference.
- **Owed to you:** lent, less paid back to you.
- **You owe:** borrowed, less what you paid back.
- What is still owed is listed for "Paid back". Paying back more than is owed is refused.

### Limits

New records count towards the plan's `records_per_day` (per person) and `records_per_book_per_day` (ADR-108). Corrections and moves never count, so a person can always put a record right.

### Screens

- **The book page:**
  - the totals;
  - buttons for Money in, Money out, I lent, I borrowed and, when something is owed, Paid back;
  - the records, newest first, searchable by name, note or reference, by kind, and a page at a time;
  - a link to the book's categories, people and details (`/me/spaces/[id]/settings`, the MB1 screen).
- **`/me/spaces/[id]/records/new`:** one form for every kind, also used to correct a record (`?corrects=`).
- **`/me/spaces/[id]/records/[entryId]`:** the record and what happened to it, what was paid back on it, and Correct, Remove and Move.

### Not in this step

- **Saving with no network (MB2b):** the outbox for spaces and a sync endpoint. The ids made on the phone are already what it needs.
- **Help (moved later):** the help centre and Zora are built around business roles and `/app` screens. My Books help gets its own small guide, outside Zora, before the pilot.
- **Receipts on records:** come with Upload Receipt (MB3).

## Consequences

- Books can't be deleted once they hold any record, even a cancelled one (ADR-113); they can still be archived.
- Reports (MB5) read the same live records, so they can't disagree with the book page.

## Amended 19 Dec 2026 (review of My Books so far)

- **Daily limits:** a record the book refuses gives its count back (`SpaceEntitlementsService.giveBack`), so mistakes never use up the day's records.
- **Paybacks:** a payback and the cancelling of a loan take a transaction-scoped advisory lock on the loan's id. Two paybacks sent together can't pay back more than is owed, and a loan can't be cancelled while a payback lands. The book's database role can only read and add records, so rows can't be locked with `FOR UPDATE`.
- **The book page** always shows what its total means, as the plan requires; the MB2 screen had dropped that line. A collection book labels its total "Holding for others".
