# ADR-123: My Books reports and downloads

## Status

Accepted on 23 Dec 2026. Roadmap item MB5, from the My Books plan agreed in #135. Builds on ADR-113 (books), ADR-114 (records), ADR-115 (people and confirmations) and ADR-116 (receipts). No migration.

## Context

A book holds a person's records, but until now they could only scroll through them. People asked to see a month added up, to give their records to someone else (an accountant, a family member, a lender), and to keep their receipts outside Bukzora.

## Decision

### One report, read from the records that stand

- `GET /api/v1/books/:id/report?from&to` adds up a period. Anyone who can read the book can see it (`book.read`).
- It counts only **live** records: not a correcting record, and not corrected, removed or moved. This is the same rule as the book page (ADR-114), so the two can never disagree.
- Days are the book's own days (its time zone), both ends included.
- It gives:
  - money in, money out and the difference, plus lent, borrowed and paid back, each on its own line;
  - **owed now**, which is everything so far, not only the period, with how much is past its due date;
  - money by category (most money out first), by month, and by person;
  - confirmations answered and still waiting;
  - how many receipts the period's records have, their size, and whether they fit in one download.
- Money stays text in minor units (bigint) end to end.

### Downloads need a new permission: `book.export`

- Downloading takes the records out of Bukzora, so it is a separate permission from reading.
- Owner, editor and auditor roles have it. Viewers and contributors don't.
- Every download is written to the book's audit log as `book.exported`, with what was downloaded and the period.
- A stranger gets 404, as everywhere in My Books. A member without the permission gets 403.

### The spreadsheet (CSV)

- `GET export.csv`: one row per record in the period, **including** corrected, removed and moved ones. A Status column says which. Nothing is hidden, but nothing that no longer stands is mistaken for a live record.
- Opens in Excel and Google Sheets: UTF-8 with a byte order mark, CRLF line ends, amounts as plain decimals in the book's currency.
- Text that a spreadsheet would run as a formula (starting with `=`, `+`, `-`, `@`, tab or carriage return) is prefixed with `'`. Notes and names come from people, and some come from receipts read by AI.

### The statement

- `GET statement` returns the period's live records in order. Each has a running balance, starting from the balance brought forward from before the period.
- "In" is money in, borrowing and being paid back. Everything else is out. The statement's totals therefore include lending and repayments, and say so, while the report's "money in" and "money out" don't.
- The web page `/me/spaces/:id/statement` is made to print, or to save as a PDF from the phone's print screen. On a phone each record is a short block; on paper it is a table. The app's header is hidden when printing.
- At most 2,000 records (413 `TOO_MANY_RECORDS`): choose a shorter period.
- It says it is made from the book's records and is not a bank statement.

### The receipts (ZIP)

- `GET receipts.zip` holds each original file of the period's records once, byte for byte, plus `receipts.csv`. That file says which record each one belongs to, with its SHA-256.
- File names are the record's day, type and amount, so they sort by date.
- The ZIP is written as it goes, uncompressed (receipts are already compressed images and PDFs), by a small writer in the API (`store-zip.ts`). A large download never sits whole in the server's memory.
- At most 1,000 files and 1 GB, so no ZIP64 is needed. Beyond that: 413 `TOO_MANY_RECEIPTS`, choose a shorter period. The report says this before anyone tries.
- No receipts: 404 `NOTHING_TO_DOWNLOAD`, and the screen says so without trying.
- The browser downloads the ZIP straight to disk, not into the page's memory. A quick call first renews the sign-in if it has run out.

### The screen

- `/me/spaces/:id/reports`, linked from the book page as "Reports and downloads".
- Week, month or year, earlier and later: the same picker as the business reports.
- Downloads show only to people with `book.export`.

## Consequences

- Reports, downloads and the book page all read the same live records, so they agree.
- A ZIP over 1 GB, or a statement over 2,000 records, needs a shorter period. That is plenty for a household or a personal ledger; we can add ZIP64 if real books reach it.
- The CSV is the full history of the period, including what was corrected. The statement and the report show only what stands.
- Nothing here changes a record or its history.
