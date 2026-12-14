# Bukzora

A multi-tenant business platform for small traders of any kind, anywhere:
- **Selling:** quick sales at the counter and offline, held sales, amount-only sales, a sales desk → cashier → store keeper flow, returns and swaps, and receipts and invoices sent on WhatsApp.
- **Customers and money:** customers and what they owe, with statements and reminders; suppliers; jobs for service businesses; expenses and cash per shop; revenue, money collected and profit only when it can be trusted (ADR-075, ADR-076).
- **Stock:** packs and units, variants, batches and expiry, serial numbers and IMEIs, reorder rules, transfers, and camera scanning.
- **Capture:** reading photos and voice notes into rows, and saying a sale offline on the phone.
- **Bukzora Online** (ADR-078–ADR-081): a storefront at the business's own link, with WhatsApp orders, enquiries, a QR poster, and a QR code on receipts.
- **Staff:** roles, staff and shop phones with PINs in one place (ADR-077), and phone alerts (ADR-083).
- **Under every record:** double-entry books.
- **Admin portal for Bukzora's own staff:**
  - find businesses and people;
  - a support inbox, fed by Help in the app (ADR-085);
  - support codes, a timeline per business, Needs attention, and emails sent (ADR-086);
  - suspensions, limits and pilot measures;
  - plans and payments recorded by hand (ADR-084, ADR-087).

**Status: pre-pilot.** Bukzora is being made ready for a controlled pilot with a few Nigerian businesses. It is not generally available and holds no security or data protection certification.
- Where each part stands: `docs/PILOT_READINESS_STATUS.md`.
- The verdict: `docs/PILOT_READINESS_REPORT.md`.
- How to deploy and run the pilot: `docs/PILOT_DEPLOYMENT_RUNBOOK.md`.

**Not built:**
- card or online payment gateways (plans are paid by transfer and switched on by Bukzora staff);
- payment on the storefront (customers order on WhatsApp);
- automatic WhatsApp messages (sending is by tap);
- AI agents ("Ask Zora");
- PostgreSQL row-level security (ADR-043).

## Prerequisites

- Node.js 22+
- pnpm 10.12.1 (`corepack enable` or `npm i -g pnpm`)
- PostgreSQL 16 (Docker Compose is the documented path)

## Local setup

```bash
cp .env.example .env
docker compose up -d postgres redis
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm dev
```

- Web: http://localhost:3000
- API health: http://localhost:3001/health
- Admin portal (Bukzora staff, ADR-037): `pnpm --filter @bizora/admin dev`, then http://localhost:3002. It needs `ADMIN_WEB_ORIGIN=http://localhost:3002`, Google sign-in settings and `ADMIN_BOOTSTRAP_EMAILS` on the API.
- Seeded users (local only): `alice@tenant-a.test` / `bob@tenant-b.test` with password `LocalOnly!Passw0rd`

Invite tokens are omitted from API responses unless `INVITE_TOKEN_EXPOSE=true` (local/dev only).

## Quality gates

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm audit --prod
```

Tenant isolation tests (`apps/api/src/tenant-isolation.test.ts`, and the route-by-route matrix `tenant-matrix.test.ts` from ADR-043) are blocking. CI also runs the browser tests (`apps/web/e2e`, `apps/admin/e2e`), Gitleaks and Terraform validation.

Pilot checks: `node --experimental-strip-types scripts/pilot-readiness-check.ts` (add `--url <staging>` to check a running environment). Performance: `scripts/perf-baseline.ts` (`docs/PILOT_PERFORMANCE_BASELINE.md`).

The remaining `pnpm audit` exception is documented in `docs/adr/ADR-004-pnpm-audit-exception.md`.

## Tenancy and auth

See `docs/security/tenancy.md`, `docs/architecture/overview.md`, and ADRs under `docs/adr/`.

Tenant context is server-derived from the verified session. Do not send `X-Tenant-Id`, `X-Organization-Id`, `X-Business-Id`, or `X-Branch-Id` — those headers are ignored. Use `POST /api/v1/auth/select-context` to change the active business or branch.

## Deploy (Google Cloud)

See `docs/deployment.md` for the first-time runbook: state buckets, Terraform, the JWT secret, GitHub environments, deploy, rollback, and logs.

Images are built from `apps/api/Dockerfile`, `apps/web/Dockerfile` and `apps/admin/Dockerfile` and deployed by `.github/workflows/deploy.yml`. Do not apply `infra/cloudrun/*.yaml`.

Set `TRUST_PROXY=true` in production. The API trusts `TRUST_PROXY_HOPS` hops (default 1). Check the right number on staging before the pilot (runbook, step 4): requests reach the API through the web service.

## Known limitations

- **Row-level security** is not enabled in PostgreSQL. Isolation between businesses is enforced in the API from the signed-in session, and is tested route by route (ADR-043). It is required before general availability (issue #43).
- **Email** is sent by Resend on staging. Production refuses the console provider. Invitation links are never returned by the API in staging or production (ADR-042).
- **A sale can be recorded before products are set up** (ADR-049, `docs/catalog/QUICK_CATALOG.md`). Typed items are remembered for the business. Profit is not invented when a cost is missing. A spreadsheet of names is CSV or pasted text; Excel files are not read.
- **Offline voice sales** are experimental (ADR-040, ADR-041, ADR-044, `docs/voice/README.md`):
  - English only, measured on read-out Nigerian English and a few Pidgin-influenced sentences (`docs/voice/benchmark.md`), not on real market sales or physical phones;
  - every sale is reviewed before it is saved;
  - the models (Standard about 77 MB, Best accuracy about 249 MB) are fetched at build time and checked against `apps/web/src/lib/voice/models.lock.json`.
- **Sign-in limits** (`@nestjs/throttler`) are kept in Postgres (ADR-036), so every `bizora-api` instance counts the same attempts.
- **Restores** are documented (`docs/runbooks/restore.md`), but the drill has not been run yet, so no recovery time is promised.
- **Plans** (ADR-084, ADR-087): every business starts on Free: 2 shops, 1 staff member, 1 shop phone and 5 photo reads a day.
  - Paid plans are recorded by hand in the Admin portal.
  - Plans end on their date by themselves.
  - Reminders before a plan ends, and upgrade requests from the app, are still to come.
  - The homepage shows the Free numbers: change `apps/web/messages/en.json` (`public.plans.free`) when Free changes.
- **Phone alerts** go out on the next request after a change, since Cloud Run gives no CPU between requests (ADR-083). On iPhone they need Bukzora added to the home screen.
- More limits, by area: `docs/deployment.md`, Known limitations.
