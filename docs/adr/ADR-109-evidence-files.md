# ADR-109: Evidence files in a private Cloud Storage bucket

## Status

Accepted on 16 Dec 2026. Task F4 of the My Books and Cooperatives plan:
- part 1 is the storage itself (Terraform, #139, applied on staging on 16 Dec);
- part 2 is the evidence tables, uploads, and reading receipts (migration 0078).

It amends ADR-018 for receipts only.

## Context

My Books and Cooperatives keep the **original** receipts, transfer screenshots and PDFs that people upload as evidence (document 1, sections 1.3 and 1.4). They must stay unchanged and private, and be shown only to people allowed to see the record.

Product photos are small resized images kept as `bytea` in Postgres. Evidence is different:
- it is kept as uploaded, up to 10 MB a file;
- it grows with every record;
- it may be needed years later in a dispute.

Putting it in the database would grow backups and slow restores for no benefit.

## Decision

- **One bucket per environment:** `<project>-evidence`, in the same region as everything else.
  - Uniform bucket-level access, with public access prevention **enforced**.
  - There are no public URLs and no signed URLs.
  - Google encrypts it at rest by default.
- **Access:** only the API's service account (`bizora-api-run`) can read and write it, through `roles/storage.objectAdmin` **on this bucket alone**. Every file goes through the API after its space check (ADR-107).
- **Recovery:** versioning is on. A file deleted or replaced by mistake can be recovered for 30 days, after which old versions are deleted.
- **Configuration:** the API gets the bucket name as `EVIDENCE_BUCKET`.
  - Without it, files are kept in memory, for tests and local work only.
  - In production without it, uploads are refused (503).


## Part 2: files, and reading receipts

### Uploading

- **The request:** the file itself is the request body, with no base64. Its name goes in `X-File-Name`.
- **Checks:**
  - up to 10 MB;
  - the kind is read **from the file's first bytes**, whatever the phone said: JPEG, PNG, WebP, HEIC/HEIF or PDF;
  - anything else is refused with "Upload a photo, screenshot or PDF of the receipt."
- **Storing:**
  - the object name is `space/<space id>/<SHA-256>`;
  - the upload uses `ifGenerationMatch=0`, so an original can never be overwritten.
- **The row:** `evidence_files` keeps the kind, size, hash, name, uploader and time. Its row-level security policy is the same as the other space tables (ADR-107).
- **Duplicates:** the same file uploaded twice in a space is the same evidence. The answer says `duplicate: true`, with how many records already use it (`evidence_links`, filled in from MB2), so the app can warn.

### Viewing

- Only through `GET /spaces/:spaceId/evidence/:id`, after the space guard.
- Who: owners, editors, contributors, viewers and auditors of a book; officers who handle money in a group.
- How it is sent:
  - `Cache-Control: private, no-store`;
  - `nosniff`;
  - a `sandbox` content security policy;
  - shown inline under a neutral file name.

### Reading a receipt

- **The reader:** a receipt reader on the same model and project as AI capture: Gemini Flash-Lite on Vertex, as the API's service account (ADR-094). It has its own short prompt and a response schema: each field has a value and whether the model is sure.
- **Why not a capture target:** capture targets produce rows for business imports, with product names and the business's own data. Its own reader keeps business prompts and receipt prompts apart.
- **Fields:**
  - amount and currency;
  - date and time;
  - direction (in or out) and status (successful, pending, failed);
  - sender and recipient name, bank and account;
  - reference and narration.
- **The answer is untrusted.** `cleanReceipt` keeps only clean, believable values:
  - amounts parse to minor units (bigint) and are above 0;
  - currencies are real ISO codes;
  - dates are real and not after today in the book's time zone;
  - times are real;
  - direction and status are from fixed lists;
  - text is cut to size, with control characters, zero-width and direction marks removed;
  - **account numbers keep only their last 4 digits.**
  - Anything else becomes **missing**: left empty, never guessed. A field the model was not sure of is **check** ("Please check"). A currency other than the book's is also **check**.
- **Text on a receipt is data.** An instruction printed in a narration stays a narration to show; it never changes what Bukzora does.
- **Limits and costs:**
  - each reading counts one of the person's **receipt reads a day** (ADR-108), and past the limit the answer says they can still type the details;
  - reading is for books for now; groups get it with group plans;
  - the reading is metered as `space_receipt` on the Costs page (ADR-093).
- **What is kept:** the reading is stored in `evidence_extractions` (fields, model, tokens). `accepted_fields`, what the person finally saved, is filled in from MB3, to measure accuracy.
- **No record is created by reading.** It is a draft for a person to check.

### Amending ADR-018

ADR-018 says capture media is never stored.
- That stays true for AI capture in businesses, and for voice: audio for voice records will not be kept either (MB3).
- **Receipts uploaded as evidence are the exception.** They are kept on purpose, as the person's evidence, in the private bucket above.

## Applying

Terraform adds 3 things and changes 1, plus a new output:
- **Adds:** the Cloud Storage API, the bucket, and the bucket permission for the API.
- **Changes:** the API service, to set `EVIDENCE_BUCKET`.

Nothing is destroyed. The steps are in `docs/deployment.md` under "Evidence bucket".
