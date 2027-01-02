# ADR-143: My Books collections: rent, dues and levies from a list of people

## Status

Accepted on 2 Jan 2027. The owner asked, in a voice note, for books that collect money from a list of people:
- rent from 50 tenants, ₦30,000 each once a year;
- monthly dues for a community organisation;
- a mandatory ₦5,000 donation, or one with no set amount.

The list is uploaded once (typed, pasted or from a CSV file) and used again. Each person is marked paid or not paid, with optional proof. The owner chose to allow part payments, and that the book owner chooses what a share link shows.

This is the first of three parts:
1. lists, collections, rounds and payments (this ADR);
2. reading a photo or file of "who paid" and matching it to the names;
3. the share link for a WhatsApp group.

## Context

My Books has people and records (ADR-113, ADR-114), but no way to say "these 50 people each owe ₦30,000 this year" and see who hasn't paid. Cooperatives (ADR-131 onwards) does something similar for groups, but with officers, rules, a ledger and two-person checks. That is too heavy for a landlord or a dues secretary keeping their own book.

## Decision

- **Lists.** `book_lists` and `book_list_people` (migration 0100) hold named lists of the book's people (`book_people`).
  - People are added by choosing them, by pasting lines (the same reader as group members, CO2: numbering, bullets and WhatsApp times removed, phones checked, never guessed), or from a CSV, Excel or Word file already uploaded to the book (turned into text as in ADR-140, with the sheet names and a heading row left out).
  - A pasted list is checked first: who is added, who is new to the book, and lines that couldn't be read.
  - A name already in the book, with the same phone or no phone, is the same person.
  - Taking someone off a list keeps the row with the time, so past rounds still know who was on it.
  - Up to 50 lists, and 1,000 people a list.
- **Collections.** `book_collections`: a list, a name, an amount each (or none for any amount), once, monthly or yearly, a start day and an optional money in category. Up to 100 open at a time. The id is made on the phone; the same collection sent again is saved once.
- **Rounds.** `book_collection_periods`: one for a one-off collection, otherwise one a month or a year from the start day.
  - Monthly rounds fall on the start's day, or the month's last day when it is shorter (31 January, 28 February, 31 March).
  - Yearly rounds fall on the anniversary (29 February is 28 February in other years).
  - Rounds are made when the collection is opened, up to today (at most 120 at once), so no scheduled job is needed.
- **Lines.** `book_collection_dues`: one per person per round, with what they owe this round. The owner can set a different amount for one person, never below what they have paid.
  - Someone added to the list joins the round now of each open collection.
  - Someone taken off leaves it, unless they have paid in it.
- **Payments are records.** A payment is an ordinary Money in record (`book_entries`) that names the line (`collection_due_id`).
  - The book's totals, reports, downloads, proof, confirmation links and the offline outbox all work with no new path.
  - The record must be this book's, money in, from the same person, and the collection open.
  - A fixed amount can't be overpaid; the line is locked while checking, so two payments at once can't both fit.
  - What a line has paid is always worked out from the live records. A removed record stops counting, and a corrected one keeps paying the same line through its replacement (while it is still money in from the same person).
  - The record's fingerprint includes the line only when one is given, so records kept offline before this change still match.
- **States.** Paid (the full amount, or anything for an open amount), Part paid (with what's left), Not paid.
- **Who does what.** A new permission, `book.collect`, for owners and editors, makes and changes lists and collections. Anyone with `book.record` (contributors too) records payments. Viewers and auditors see them.
- **Screens.** Book › Collections (collections with the round now, and lists), New collection, the collection (round picker, filters, search, Paid for the full amount left, Part with an amount and optional proof, Different amount, Close), and a list (paste and check, file, remove).

## Consequences

- A landlord can see at a glance that 2 of 3 tenants paid and 1 paid part, and the rent is in the book's totals.
- Undoing a payment is removing the record, as for any record, so the history stays.
- Still to come: reading a photo of a handwritten "who paid" list, and the share link (parts 2 and 3).
- Not done:
  - per-person due dates within a round, such as tenants' own anniversaries;
  - reminders to people who haven't paid;
  - waiving a line.
