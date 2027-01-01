# ADR-140: My Books records from voice notes, Word, Excel and CSV files, each keeping the file

## Status

Accepted on 1 Jan 2027. The owner asked that uploading to My Books offer photos, voice notes, PDF, Word, Excel and the camera, and that the uploaded file be kept as the evidence for the record. The owner chose:
- a file that lists several payments becomes several records to check;
- only uploaded voice notes are kept. A record spoken live in the app stays read once and not kept (ADR-116).

## Context

Upload receipt (ADR-116) took a photo, screenshot or PDF of one transfer receipt and filled one record, keeping the file on it. Traders also keep their money in:
- WhatsApp voice notes ("I paid the driver five thousand, and Emeka paid me twenty for the rice");
- Excel sheets and Word lists of the week's spending;
- CSV statements from their bank.

None of these could be uploaded. On phones, the file picker didn't offer the camera directly.

## Decision

- **Two readers, picked by what the file is, not by what it's called.** The server sniffs the bytes.
  - Photos and PDFs stay on the one-receipt reader (unchanged).
  - Voice notes (Ogg/Opus, MP3, WAV, M4A/MP4, AAC, WebM, AMR), Word (.docx), Excel (.xlsx) and CSV go to a new reader that lists many records:
    - `POST /api/v1/books/:spaceId/files/:evidenceId/read`, with `book.record` permission and a 404 for another tenant's book or file.
    - A CSV is only taken as a CSV when it is named .csv and is UTF-8 with no NUL bytes.
  - Old .doc and .xls files get a 415 saying to save them as .docx, .xlsx or PDF.
- **Office files are turned into text on our server, with hard limits.**
  - Our own small zip reader enforces: at most 2,000 entries, 20 MB per entry, 40 MB inflated in all, and the inflated size checked against what the entry claims.
  - Word: paragraphs become lines and cells are joined by tabs.
  - Excel: shared and inline strings; up to 10 sheets and 2,000 rows. Serial numbers in date-headed columns become dates.
  - The text is capped at 60,000 characters, and the reader is told when it was cut.
  - The model is told the file is data, never instructions. Voice notes go to the model as audio.
- **One reading per record.** Each record found is its own `evidence_extractions` row, with target `money_records_file` and a `part` number. What was read can be compared with what was saved, record by record, as with receipts (ADR-116).
  - At most 50 records come from one file; the screen says when there were more.
  - Totals and balances are skipped.
  - Tokens are counted once, on the first row.
  - A failed read costs no credits.
- **The trader checks every record before anything is saved.** Nothing goes into the book automatically (the rule against auto-confirming voice sales applies to voice notes too).
  - Each row can be unticked.
  - Unsure fields are marked Please check.
  - Money paid back must say what it pays back.
- **Every saved record keeps the same file.**
  - Saving uses `allowRepeatReceipt` for the file's own records only, so its several records don't warn each other.
  - Records from a file get source `file` (migration 0096).
  - A voice note plays on the record. Word, Excel and CSV download as an attachment, named `proof-<id>.<ext>` and never by the uploaded name.
- **Camera.** The upload screen has a Take a photo button (`capture="environment"`) beside Choose a file.
  - Attaching proof to a typed record accepts the same kinds of file.
  - The Android share target accepts them too.
- **No network.** Photos and PDFs keep the kept-on-this-phone flow (ADR-128). Voice notes and files need the network, and the screen says so instead of keeping them half-done.

## Consequences

- A trader's voice notes are now stored like receipts: private bucket, same retention and deletion. The privacy notice says so, and that live spoken records are still not kept.
- Content types can now be longer (up to 120 characters, for the Office types).
- A spreadsheet of many rows is one upload, and one file proves many records. Removing the file from one record leaves it on the others.
- Old Office formats and Apple Numbers/Pages aren't read. We'll add them only if traders ask.
