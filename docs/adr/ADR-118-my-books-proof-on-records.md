# ADR-118: My Books, proof on records and choosing the book for an upload

## Status

Accepted on 21 Dec 2026. Follows MB4. Builds on ADR-109 (evidence), ADR-114 (records), ADR-116 (receipts and voice) and ADR-117 (confirmation). No migration.

## Context

Owner feedback after MB4:

- Typed records had no way to carry proof. Only records filled from a receipt kept the file.
- A receipt or invoice could only be uploaded from inside a book. People with several books want to upload first and then say which book it is for.
- Several My Books screens were misaligned on a 360 px phone: totals overlapped, action buttons were ragged, long references ran off the card, and the receipt step was wider than the screen.

## Decision

### Proof on a typed record

- The record form has a "Proof of the transaction" block under the reference. It takes photos and PDFs, up to 10 MB each and 5 per record (`BOOK_ENTRY_MAX_RECEIPTS`).
- Each file is uploaded as soon as it is chosen (`POST /api/v1/spaces/:id/evidence`), and its id is sent with the record in `evidenceIds`. A file can be taken off before saving.
- The repeat-receipt check of ADR-116 applies unchanged (`RECEIPT_REPEATED`, then "Add anyway").
- Uploading needs the network. Offline, the form says so and the record can still be saved through the outbox (ADR-115); proof is added later.

### Adding proof to a saved record

- `POST /api/v1/books/:spaceId/entries/:entryId/proof` with `{ evidenceIds, allowRepeatReceipt? }` (`book.record`).
- **Only the record's maker, or someone with `book.correct`,** may add proof. Others get 403; strangers get the usual 404.
- **Only live records in an open book.** Cancelled, corrected or moved records, and records in archived books, give 400.
- Ids already on the record are skipped, so a retry is harmless. More than 5 in total gives 400.
- The record row itself is not touched: `book_entries` stay immutable, and proof is a new `evidence_links` row. Each addition is audited as `book.entry.proof_added`.
- Proof cannot be taken off a saved record. A wrong file is dealt with by correcting the record, which keeps the history.
- A confirmation link already sent keeps the receipt it was sent with (ADR-117).
- The record page lists each file as "Receipt uploaded by {name}". `GET` on a record returns `canAddProof`, so the page shows "Add proof" only to people allowed to use it.

### Upload from the My Books home

- The home page has "Upload receipt or invoice" next to "Start a book" when the person has a book.
- The chosen file goes into the same saved copy the share target uses (cache `bizora-share`, ADR-116), and the person is taken to `/me/share`: "Which book is this for?", with the file name shown.
- Choosing a book opens that book's receipt form, read and filled as in ADR-116. Nothing is uploaded until a book is chosen, so the file is only ever stored in the book the person picked.

### Layout on small phones

- Totals are label-and-amount rows on phones and three columns on wider screens.
- Add buttons are a two-column grid on phones and four columns on wider screens, all the same width.
- Record details wrap long values instead of overflowing; record actions are full-width on phones.
- File inputs are hidden inside labelled buttons, so they never widen the page.
- Checked by screenshots at 360 px and 1280 px.

## Consequences

- A record can now carry proof whether it was typed, read from a receipt or spoken.
- The free plan's daily receipt reads are counted only when a receipt is read to fill the form. Attaching proof does not count as a read.
- Tests: `book-receipts.test.ts` (adding proof later, permissions, repeats, limits), the tenant matrix, and `my-books-proof.e2e.ts`.
