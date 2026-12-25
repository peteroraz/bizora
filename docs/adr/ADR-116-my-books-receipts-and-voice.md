# ADR-116: My Books, receipts and spoken records

## Status

Accepted on 19 Dec 2026. Task MB3 of the My Books and Cooperatives plan. Builds on ADR-109 (evidence and receipt reading), ADR-114 (records) and ADR-115 (records with no network). Migration 0084.

## Context

F4 built private storage for receipts and a receipt reader, but nothing used them. MB3 puts receipts on records, lets a person fill a record from a receipt or from their voice, and checks before the same receipt backs two records.

## Decision

### Receipts on records

- A record takes up to 5 `evidenceIds`: this book's own uploads, linked through `evidence_links` (entity `book_entry`). The file is never changed.
- **Same receipt twice:** a receipt already on another live record in the book is refused with `RECEIPT_REPEATED`: "This receipt is already on a record from 12 Dec. Add anyway?". The person can send it again with `allowRepeatReceipt`. One receipt can honestly cover two records, so the person decides.
- **Corrections** carry the receipts to the corrected record. The old record is cancelled first, so its receipt doesn't count as a repeat.
- **Moves** take the receipts along. The other book gets its own `evidence_files` row for the same unchanged file in storage, so row-level security still keeps every book's rows apart.
- **Wording:** "Receipt uploaded by {name}". A receipt is never described as a confirmed payment.

### Filling a record from a receipt

- Upload, then read (the existing ADR-109 routes), then the same record form opens filled in.
- Fields the reader wasn't sure of are marked **Please check**. A field it couldn't read stays empty.
- A time later than now becomes now, marked to check.
- Notes are shown when the receipt says pending or failed, is in another currency, or was uploaded to the book before.
- **When the day's receipt reads are used up,** or reading is off or fails, the receipt stays attached and the person types the details.
- `readingId` on the saved record stores what the person kept in `evidence_extractions.accepted_fields`, once, so reading accuracy can be measured.

### Spoken records

- `POST /api/v1/books/:spaceId/voice` (`book.record`) takes up to a minute of sound, base64 (body limit 4.5 MB on this route only).
- The same Gemini model as receipt reading fills `kind`, `amount`, `date`, `personName`, `category` (only one of the book's own categories) and `note`, each sure or to check. People may speak English, Pidgin or a mix.
- **The sound is never kept or logged** (ADR-018). Only the fields are stored, as an `evidence_extractions` row with target `money_record_voice` and no file. Migration 0084 makes `evidence_id` nullable for that target only.
- Each use counts towards the plan's `voice_records_per_day`; when it runs out, the person types.
- What was said is plain text in the note, never an instruction to the model.

### Getting a receipt in

- **Android:** the installed app is a share target (`share_target`, `POST /me/share`, field `receipt`, photos and PDFs). The service worker keeps the shared file in its own cache, never sending it anywhere, and opens `/me/share`. There the person picks a book, and the file is uploaded and read like a chosen one. The cache is cleared when used and on sign-out.
- **iPhone** has no share target for web apps, so the upload screen says how: save the receipt as a picture or screenshot from the bank app, then choose it.

### Needs the network

Uploading and reading need the network and say so. A record that already has its receipt uploaded can still be saved with no network: it waits on the phone with its `evidenceIds` (ADR-115). Keeping receipt files on the phone to upload later is not in this step.

## Consequences

- A book can hold the receipt behind every record, viewable from the record.
- The Admin costs (ADR-093) see `space_receipt` and `space_voice` reads separately.

## Amended 19 Dec 2026 (review of My Books so far)

- **Failed reads give the count back:** a receipt or recording Bukzora couldn't read (the model failed or timed out) returns its count to the day's receipt reads or voice records.
- **Still open from the plan:** keeping the receipt's banks and masked account numbers on the record (today they stay in the reading and on the receipt itself). Receipt files saved on the phone with no network, "to be read" later, are done in ADR-128.

## Amended 25 Dec 2026 (how a record was filled)

A record saved from a reading now keeps where it came from: `source` is `receipt` or `voice` when the record carries the person's own reading from this book, and `typed` otherwise (a receipt attached as proof doesn't count). Until now every record was saved as `typed`, found in MB6 (#158). Records saved before this stay `typed`: records are never changed after saving (ADR-114), and the pilot had not started.
