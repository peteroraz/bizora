# ADR-109: Evidence files in a private Cloud Storage bucket

## Status

Accepted on 16 Dec 2026. Task F4 of the My Books and Cooperatives plan, part 1: the storage itself (Terraform). Part 2 (the evidence tables, uploads, and reading receipts) extends this ADR. Part 2 also amends ADR-018 for receipts only.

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
- **Configuration:** the API gets the bucket name as `EVIDENCE_BUCKET`. Until part 2 ships, the API does not use it.

## Applying

Terraform adds 3 things and changes 1, plus a new output:
- **Adds:** the Cloud Storage API, the bucket, and the bucket permission for the API.
- **Changes:** the API service, to set `EVIDENCE_BUCKET`.

Nothing is destroyed. The steps are in `docs/deployment.md` under "Evidence bucket".
