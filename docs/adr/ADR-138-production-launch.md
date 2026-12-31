# ADR-138: Production at bukzora.baseportals.app, with staging's data

## Status

Accepted on 29 Dec 2026. The owner chose to launch production today with shops and My Books, groups off, and to move every existing business and account from staging.

## Context

Everything runs on staging (bizora-staging.baseportals.app), including real pilot shops. Production's Terraform (`envs/prod`) was an early copy from 11 Dec: no address, no email, no Google sign-in, no AI. The owner wants the public address bukzora.baseportals.app now, and the shops and people already on staging to keep their data.

## Decision

### Production

- Project `bizora-productions`, as planned. The web app is at **bukzora.baseportals.app** and Admin at **admin-bukzora.baseportals.app**, both through Cloud Run domain mappings, with records added in Cloudflare (DNS only).
- It matches staging: Resend email from `no-reply@mail.baseportals.app`, Google sign-in, Gemini reads on Vertex AI with minimal thinking.
- It differs from staging:
  - a `db-g1-small` database with point-in-time recovery;
  - one API and one web instance kept warm;
  - deploys only from a published release, approved in GitHub's `production` environment.
- It has its own sign-in key, so a staging sign-in or link never works on production. It uses staging's Resend key and Google client, with production's addresses added to the client.
- Google's bill on the Costs page waits until production's billing export is chosen.
- **Groups stay off**: Cooperatives is still being built (CO6 onwards). The per-person switch is off for everyone after the copy.

### Moving staging's data

- **The whole database is copied once, before production's first release**, with Cloud SQL's own export and import, plus the receipt and proof files (`gs://bizora-staging-evidence` to `gs://bizora-productions-evidence`). Product photos and logos live in the database.
  - Copying everything keeps every ledger, history and link between records exactly as it was. Nothing is re-entered or altered.
  - Choosing businesses one by one would mean many tables and many chances to break a link.
- **`infra/production-copy/copy-staging-to-production.sh`** does it in Cloud Shell. It first runs `before.sql` as `bizora_app`:
  - it refuses any database that already has tables;
  - it creates the `bukzora_spaces` role the import needs (Cloud SQL's import fails on a custom role that doesn't exist).
- The script then:
  1. pauses staging's API;
  2. exports and imports as `bizora_app`, so every object is owned as on staging;
  3. runs the grants to `bukzora_spaces` from every migration, whatever the export kept;
  4. runs `after.sql`.
- **`after.sql`** clears what was tied to the old address or its keys:
  - every sign-in and Admin sign-in is ended (kept, marked ended);
  - unused sign-in links expire;
  - fingerprint and face unlock are removed (kept, marked removed), because they are tied to the address;
  - phone alert subscriptions are deleted;
  - groups are switched off.

  Passwords, Google sign-in, PINs and all business data stay.
- What people redo on the new address, because phones keep it per address: sign in once, set up shop phones, turn on fingerprint or face unlock and alerts, add the app to the home screen. Records waiting on a phone must be sent before the copy. Anything recorded on staging after it isn't in production.
- **Rehearsed** on 29 Dec, from the local test database into a separate, empty PostgreSQL 16 server with a user without superuser rights, from a dump with no owners and no grants (the strictest case):
  - the role, the 65 grants to `bukzora_spaces`, the row-level security, the policies, the triggers and the functions all match the original;
  - the migrations find nothing to do;
  - the full end-to-end suite ran against the copy: 116 passed and 1 skipped. Two failed once (sign-in during the My Books test, and one of two contributions sent after the network came back); both passed when run again, with no permission errors logged.

### Staging after the move

- A new Terraform variable `moved_to`, set on staging to `https://bukzora.baseportals.app`, gives the web app `BUKZORA_MOVED_TO`.
  - Shared links (home page, online shops, receipts, statements, confirmation and invite links, guides) go to the same page on production with a **308** (permanent since ADR-139, so search engines move them too; it was a 307 at first).
  - The app's screens, sign-in and the API stay on staging, with a notice rendered on the server (no JavaScript) that Bukzora has moved and this address is for testing.
  - Printed QR posters keep working.
- With `moved_to` set, staging's plan-reminder job is paused, so the test copy never reminds real owners about their plans.
- Staging keeps a copy of real people's data from the day of the move. Replacing it with test data is a follow-up.

## Not decided here

- The legal review of the Terms, privacy notice and refund policy, the trademark search, and whether NDPC registration applies: the owner launches knowing they are open.
- Production's billing export for the Costs page.

## Tests

- Web `moved.test.ts`: only an https address is taken; shared links go to the same page with their query; the app's screens, files and the API stay; nothing changes when unset.
- The copy rehearsal above, with the end-to-end suite against the copy.
- CI's Terraform job checks formatting and validates staging and production.
