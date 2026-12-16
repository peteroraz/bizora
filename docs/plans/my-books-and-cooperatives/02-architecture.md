# 2. Architecture and integration design

## 2.1 Current state assessment

Read from the code on 15 Dec 2026 (main after #133).

### How Bukzora works today

- **Apps:**
  - `apps/web` (Next.js PWA);
  - `apps/api` (NestJS modular monolith, PostgreSQL via Drizzle);
  - `apps/admin` (Admin portal);
  - shared `packages/*`: contracts, money, ui, help, config.
- **Hosting:** Cloud Run, Cloud SQL and Terraform, in one GCP project per environment.
- **Tenancy:** organization (tenant) → business → branch.
  - A **session belongs to one workspace**: `sessions.tenant_id` and `membership_id`. `TenantGuard` reloads the membership on every request.
  - Client tenant headers are ignored, and every tenant table has `tenant_id`.
  - Isolation is enforced in the application, with a blocking isolation matrix (ADR-043). PostgreSQL RLS is not on.
- **Sign-in:**
  - email and password, Google, and staff PINs on shop phones;
  - **registering with a password always creates an organization, a business and a branch** (`IdentityService.register` takes `organizationName`);
  - a person signing in with a password and no active membership gets `NO_MEMBERSHIP` (403);
  - Google sign-in with no membership already gets a limited **`preauth` session** (no tenant), and `POST /auth/organization` then creates the business. The same `preauth` session is used to pick a workspace. `sessions.tenant_id` and `membership_id` are already nullable.
- **Money:**
  - `bigint` minor units and ISO currency codes (`@bizora/money`);
  - double-entry `journal_entries` and `journal_lines` per business; database triggers refuse edits, and corrections are reversals (ADR-013).
- **Evidence and files:**
  - product and welcome photos are stored as resized `bytea` in Postgres;
  - AI capture media is **in memory only and never stored** (ADR-018).
- **Public links:** receipts, payment receipts and customer statements use unguessable tokens (`randomBytes(24)`, base64url), **stored as plain text** on the row.
- **Notifications:**
  - `notifications` rows per `(tenant_id, membership_id)`;
  - phone alerts via web push (ADR-083).
- **Audit:** `audit_events`. `tenant_id` can be null, which is used for user-level events.
- **Plans:**
  - `plans`: code, name, a `limits` JSON object and kind;
  - `plan_prices`: plan, months, currency and price;
  - `organization_plans`;
  - `subscriptions`: what was paid, for which period;
  - the upgrade flow: request → offer → terms → payment evidence → two-person approval (ADR-097).

  All of these are **per organization**.
- **Feature switches:** `business_features`, per organization (ADR-037).
- **Offline:**
  - IndexedDB outbox; each change carries a device-made UUIDv7, which is also its idempotency key;
  - `/sync/push` with handlers per type (ADR-012, ADR-064);
  - the outbox owner is `{ tenantId, membershipId }`.
- **Scheduled jobs:** Cloud Scheduler calling cron endpoints (plan reminders, costs). `apps/worker` is a placeholder.
- **Help and language:** help articles are required for each changed screen (ADR-095); Basic Zora answers from them; English and Pidgin.
- **Admin:**
  - staff roles and two-person approvals;
  - Pilot measures and Call today;
  - Costs page (AI reads metered per tenant);
  - support view with the owner's consent (ADR-039).

### What can be reused

| Need | Reuse | Change needed |
|---|---|---|
| Accounts, passwords, Google, sessions, password reset | `identity` module as is, including the `preauth` session that Google sign-in already gives a person with no business | Use that same session as the **account session** for people without a business (password and Google alike), and let password sign-up skip the business (F1, ADR-106) |
| Data isolation | The same rule: context from the server, a scope id on every row, blocking isolation tests | New guard for spaces (F2); extend the isolation matrix to space tables |
| Roles and permissions | The pattern: permission codes, guard decorators, abilities checked server-side | New permission sets per space type |
| Money types | `@bizora/money` (bigint, currency) | None |
| Immutable records and reversals | The ADR-013 rule and its database triggers | Separate tables per domain with the same triggers |
| Idempotency | `IDEMPOTENCY_HEADER`, `idempotency` module, ids made on the phone | Key scope gains spaces |
| Offline outbox and sync | IndexedDB outbox, `sync/push`, handler registry | Owner becomes `{ kind, spaceId, userId }`; new operation types; space-aware sync endpoint |
| AI reading | `CaptureModel` (Gemini Flash-Lite via Vertex), metering, validation of untrusted output | A receipt reader on the same model and project, with its own prompt and per-field confidence (ADR-109); **storing the original** as evidence (new ADR, changes ADR-018 for receipts only) |
| Voice | Spoken entry → form, existing models | New target "money record" |
| Public links | Token links, WhatsApp share links, public pages | Store **hashes** of tokens; expiry, revoke, one answer; device evidence |
| Notifications and phone alerts | `notifications`, push sender, alert texts | Recipient can be a **user in a space**, not only a membership in a tenant |
| Audit | `audit_events` | Add `space_id`; actor is a user |
| Plans, prices, subscriptions, upgrade flow | Tables and Admin editors | A **product** on each plan (business, my_books, cooperatives); subscriber can be a tenant, a user or a group |
| Feature switches | `business_features` and the Admin switch UI | Per-user switch for the pilot (`user_features`) |
| Reports, CSV, printable pages | Report patterns, CSV export, print pages (manual, statements) | New reports |
| Help, Zora, Pidgin, help check | As is | New articles and Pidgin text for every new screen |
| Cost tracking | AI usage metered per tenant, Costs page | Meter per space too |
| Scheduled jobs | Cloud Scheduler → cron endpoint | Link expiry, due-round reminders (in-app), plan renewals |

### What must be newly built

- **Spaces:** books, groups, their members and roles, and a guard.
- **The My Books domain:** books, entries, people, categories, and links between records.
- **The Cooperatives domain:**
  - groups, members, rules and their versions;
  - rounds and what each member owes;
  - collections and their allocation to rounds, verification, hand-overs;
  - payouts, withdrawals, approvals;
  - later, loans and guarantees.
- **Evidence:** a store for original files (a private Cloud Storage bucket), and extraction results.
- **Confirmations:** requests, answers and device evidence.
- **Statement links** for members without accounts.
- **Plans and switches:** product-aware plans and entitlements, and per-user switches.

### Technical debt that matters here

- **No PostgreSQL RLS (ADR-043).** Personal and group money raises the cost of a missed `space_id` filter.
  - The plan keeps the app-level rule and its blocking tests, and adds **RLS on the new space tables from day one**. They are new tables, so there is no migration risk to business tables.
  - This is the pilot for turning RLS on everywhere later.
- **Sessions are bound to one workspace.** Spaces don't use that binding; they authorise per request (section 2.3). So no business code changes, and no switching is needed between a shop and a book.
- **Password registration requires a business.** F1 adds a second path, building on the no-business path Google sign-in already has; the business path stays the same.
- **Files in Postgres.** Product photos as `bytea` are fine at their size. Receipts are originals (PDFs, screenshots up to a few MB) and must be kept unchanged, so they go to Cloud Storage. That needs a Terraform change, applied by the owner.
- **Token links stored in plain text.** New links store a SHA-256 hash. The old receipt links stay as they are.
- **Notifications and outbox are keyed to a tenant membership.** Both are extended in a way that keeps every existing row and call working.
- **No job runner.** Reminders use Cloud Scheduler like plan reminders. That is enough for in-app reminders; SMS or WhatsApp reminders are Phase 5.

### Changes that could threaten the existing app, and how they are contained

| Change | Risk | Containment |
|---|---|---|
| Sign-in without a membership | Business screens reached without a workspace | `TenantGuard` unchanged: business routes still require an `access` session. The account session (today's `preauth`) reaches only account and space routes. Covered by the isolation matrix. |
| Plans get a product | Business limits read the wrong plan | `product` defaults to `business` for every existing plan; `EntitlementService.plan(tenantId)` unchanged; new methods for users and groups |
| Notifications and outbox owner change | Existing alerts or offline sales break | Additive columns, old shapes still accepted; existing tests and e2e must stay green |
| New bucket and Terraform | Infra drift | Its own small PR; `terraform plan` shows only additions |
| More API surface | Isolation gaps | Every new route enters the isolation matrix (blocking) |

## 2.2 Proposed architecture

```mermaid
flowchart TB
  subgraph Clients
    PWA["Bukzora PWA (apps/web)<br/>switcher: My shop · My groups · My books"]
    Pub["Public pages (no sign-in)<br/>confirmation links · statement links · receipts"]
    Admin["Admin portal (apps/admin)"]
  end
  subgraph API["apps/api (NestJS, one process)"]
    Id["identity<br/>accounts, sessions, Google"]
    TG["TenantGuard<br/>(business, unchanged)"]
    SG["SpaceGuard<br/>(books, groups)"]
    Biz["Business modules<br/>sales, stock, ledger…"]
    MB["mybooks module"]
    CO["cooperatives module"]
    subgraph Shared["Shared services"]
      Ev["evidence<br/>files + extraction"]
      Cf["confirmations<br/>links, answers, device evidence"]
      Ent["entitlements<br/>plans per product"]
      Nt["notifications + push"]
      Au["audit"]
      Sy["sync (outbox)"]
      Cap["capture model (Gemini)"]
    end
  end
  DB[("PostgreSQL<br/>business tables (tenant_id)<br/>space tables (space_id, RLS)")]
  GCS[("Cloud Storage<br/>evidence bucket, private")]
  PWA --> Id
  PWA --> TG --> Biz
  PWA --> SG
  SG --> MB
  SG --> CO
  Pub --> Cf
  Pub --> CO
  MB --> Shared
  CO --> Shared
  Biz -. unchanged .-> Shared
  Admin --> Ent
  Shared --> DB
  MB --> DB
  CO --> DB
  Biz --> DB
  Ev --> GCS
  Cap --> Vertex["Vertex AI"]
```

### Module boundaries

- **`mybooks`:** books, entries, people, categories, shared-book members, reports.
- **`cooperatives`:**
  - groups, members, rules;
  - rounds, obligations, collections, verification, hand-overs;
  - payouts, withdrawals, approvals, statements;
  - later `loans` (its own module, Phase 4).
- **Shared services** used by both:
  - `spaces`: guard, membership and roles;
  - `evidence`: files and extraction;
  - `confirmations`;
  - extended `entitlements`, `notifications`, `audit` and `sync`.
- **The module rule holds** ("modules depend on published contracts, not another module's tables"). The link from a My Books record to a group collection goes through a `cooperatives` service call, never through `mybooks` reading group tables.
- **No space module touches business tables,** and no business module touches space tables. The only shared rows are users, sessions, audit, notifications and plans.

### Data ownership

| Data | Owner | Scope column |
|---|---|---|
| Business records | The organization | `tenant_id` (unchanged) |
| A book and its entries | The book (space); its owner is a user | `space_id` |
| A group and its records | The group (space); its owner is a user | `space_id` |
| A group member who has no account | The group | `space_id` |
| Evidence files | The space they were uploaded to | `space_id` |
| Confirmation requests and answers | The book the record is in | `space_id` |
| A person's account | The person | `user_id` |

### User, space and permission model

- **User:** one account (`users`), however many businesses, books and groups.
- **Space:** a book or a group (`spaces.kind` = `book` | `group`).
  - It has a currency, a time zone and a status.
  - Its own table holds the details (`books`, `coop_groups`).
- **Space member:** a user's role in a space (`space_members`: space, user, role, status).
  - For groups, the **group member** (the person in the group's register, `coop_members`) is separate.
  - That person may or may not be linked to a user. This is how people without accounts are members.
- **Permissions:**
  - fixed **permission codes per space kind** (e.g. `book.record`, `book.share`, `coop.collect`, `coop.verify`, `coop.payout.approve`);
  - mapped from roles in code, as business roles are now;
  - the server checks them on every route.
  - "Configurable within safe limits" means:
    - an owner can add extra approvers;
    - an owner can let one officer hold two roles;
    - **separation of duties is enforced in code and can't be switched off:** reporter ≠ verifier, requester ≠ approver.

### Authorisation for spaces (SpaceGuard)

- **Space routes include the space id:** `/api/v1/spaces/:spaceId/...`, or `/books/:bookId`, `/groups/:groupId`.
- **SpaceGuard checks, on every request:**
  1. the session is valid: an `access` session (with a business) or the account session (`preauth`, without one), but not a shop staff PIN session;
  2. `space_members` has an **active** row for (that space, this user);
  3. the space is not closed;
  4. the role holds the permission the route needs.

  It then sets a `SpaceContext` (space id, kind, member id, role, currency, time zone). Services take only that context, never the id from the request body.
- **Why this is safe:** an id in the URL is fine because membership is checked against the signed-in user from the server's session. This is the same principle as today ("context from the verified session"), applied per request.
- **Shop phones:** staff PIN sessions are refused on space routes. A shop phone is a shared device, and personal or group money must not be reachable from it.
- **RLS on space tables:**
  - each request sets `app.space_id` in the transaction;
  - space tables have a policy `space_id = current_setting('app.space_id')::uuid`.
  - Public link routes use a narrow database function that reads one record by token hash.

### Transaction and accounting boundaries

**My Books: a simple book of entries, not double entry.**
- Each `book_entries` row has a direction (in or out), a kind, an amount and a currency.
- Totals are sums by kind. A loan book's "owed" is a sum over its open lends and borrows.
- Entries are immutable (trigger). A correction or move is a reversal plus a new entry, linked.
- Why not double entry: people aren't accountants, and a book isn't a set of accounts. Integrity comes from immutability, idempotent ids, and derived totals that are never stored as editable numbers.

**Cooperatives: double entry, in the group's own journal.**
- `coop_journal_entries` and `coop_journal_lines`, with accounts per group:
  - each member's savings;
  - money held by each collector, by the treasurer, and in the bank;
  - contributions due;
  - penalties and fees;
  - payouts and withdrawals;
  - later, loans receivable.
- **What posts and what doesn't:**
  - **only verified** collections, approved-and-paid payouts, settled withdrawals, verified hand-overs and charges post;
  - reported collections never post: they are "reported" rows waiting.
- The journal is immutable, with reversals, and balanced in the database (sum of lines = 0 per entry).
- **Why double entry here:**
  - a group holds other people's money in several places;
  - "available" by place and "member balance" must always add up;
  - auditors need a trail.
- The **posting logic** reuses the shape of the business ledger (posting service, triggers). The **tables are separate**, so no group money can land in a business's books.

**Expected versus collected:**
- **Expected:** `coop_obligations` (one row per member per round, from the rules version in force).
- **Collected:** collections, allocated to obligations. Arrears are worked out from the two, never typed in.

**Business:** no change. Nothing in My Books or Cooperatives posts to `journal_entries`.

### API approach

- **REST under `/api/v1`,** with the same conventions:
  - JSON `{ data }` answers and problem errors;
  - an idempotency header on writes, with ids made on the client for anything that can be made offline;
  - cursor-paged lists.
- **Contracts in `packages/contracts`:** zod schemas, permission codes, operation types. Shared by web and api.
- **Public link routes** live under `/api/v1/public/...`. They are rate-limited per token and per IP, and never take a session.
- **Admin routes** under `/api/admin/v1/...` for plans, switches and support.
- The full list is in document 3.

### Mobile and PWA

- **Same PWA and install.** The switcher lives in the app shell.
- **Offline:**
  - My Books entries and Cooperatives collections use the outbox (new operation types), with the ADR-105 behaviour: saved screens, a note on saved figures, time limits;
  - space screens join the saved-screens list for people who use them;
  - space answers are purged on sign-out, like business ones.
- **Sharing receipts in:**
  - **Android** (Chrome, installed PWA): `share_target` in the manifest. Shared files arrive at `/app/books/share`, are held by the service worker, and open "Upload Receipt" with the file attached.
  - **iPhone and iPad:** Safari doesn't support share targets for web apps. Fallback: **Upload Receipt** opens the file picker (Photos, Files, the camera), plus a help article: "save the receipt image, then upload it".
  - **Laptops:** drag and drop or file picker. On desktop Chrome or Edge, an installed PWA may also appear as a share target.
  - A native app is only considered if iPhone sharing turns out to matter a lot in the pilot.
- **Phones first:** the cheapest Android phones on 3G are the test baseline. Budgets: the New record screen ≤ 120 KB of JavaScript; a statement link page ≤ 60 KB, because members open it from WhatsApp.

### Document processing

1. **Upload:** the file (JPEG, PNG, WebP, HEIC as taken, or PDF; ≤ 10 MB; content type checked by its first bytes, not its name) goes to the API.
   - The API computes its SHA-256 and stores the original in the **evidence bucket** (private, uniform access, no public URLs, encrypted at rest by Google). The object name is `space/<spaceId>/<sha256>`.
   - An `evidence_files` row keeps type, size, hash, uploader and time.
   - The same file uploaded twice in a space is the same evidence, which drives the duplicate warning.
2. **Extraction:** on request, and within the plan's daily scan limit, the API sends the file to the receipt reader (Gemini Flash-Lite on Vertex, as AI capture; ADR-109).
   - The model's answer is untrusted, so it is validated:
     - amounts parse to minor units;
     - dates are real and not in the future;
     - the currency is known.
   - Each field gets `value` plus `confidence`: `sure`, `check` or `missing`.
   - Anything not validated becomes `missing`. **Nothing is invented.**
   - The result is stored in `evidence_extractions` (model name, tokens, fields) for accuracy measurement and cost.
3. **Viewing:** files are streamed through the API after a SpaceGuard check. Never a public bucket URL.
4. **Retention:** files live as long as the record they belong to. Deleting a book (if empty) or an account removes them after a short recovery window (document 5).

### Notifications

- **In-app:** notifications gain an optional `space_id` and `user_id` recipient. Existing business rows still use `membership_id`, so old rows work unchanged.
- **Kinds:**
  - `confirmation.answered`, `confirmation.expiring`;
  - `coop.collection.to_verify`, `coop.collection.rejected`;
  - `coop.payout.approve`, `coop.withdrawal.update`;
  - `coop.round.due` (to officers);
  - Phase 4: `loan.guarantee.request`.
- **Phone alerts:** the same web push, with per-user subscriptions. Business alerts are unchanged.
- **WhatsApp:** only **share links** opened by the person (`wa.me`), as now. No WhatsApp or SMS provider, by the owner's decision.
- **Email:** confirmation answers and guarantor requests can also go by email when the person has an address, using the existing email delivery.

### Confirmation links (shared service)

- **The token:** 32 random bytes (base64url) in the link path. Only its SHA-256 is stored, so a database leak gives no usable links.
  - The URL holds nothing else: no amount, no name.
  - The page loads its details from the API with the token.
- **The snapshot:** what the recipient sees is frozen in `confirmation_requests.snapshot` when the link is made. Its SHA-256 is stored too. The answer records the hash of the snapshot it answered.
- **State:** `pending → answered | expired | revoked`, held in the database.
  - The answer insert is unique per request, so a double submit becomes "already answered".
  - The page form carries a one-time nonce, which stops cross-site replay.
- **Device evidence,** recorded server-side with the answer:
  - time;
  - IP, stored in full, shown masked, plus a rough area from IP;
  - user agent, or client hints where the browser offers them;
  - language and time zone;
  - screen size;
  - a first-party "seen before" cookie id;
  - GPS only after the person taps "Share my location" and allows it.
- **Retention:** the evidence is kept as long as the record, then deleted on the same schedule.
- **Abuse:**
  - rate limits per link and per IP;
  - the page never asks for a password, a code or money;
  - it shows a fixed Bukzora layout and a **Report this link** button, which flags the link for Bukzora staff and freezes it.

### Statement links (Cooperatives)

- The same token design, for a member's read-only statement. No answers, no actions.
- They expire after 30 days and can be revoked.
- Opening one is logged (time and rough area) for the treasurer's audit.

### Plans and entitlements

- **Separate tables (ADR-108):** `space_plans` (product `my_books` or `cooperatives`) and `space_plan_prices`, apart from business `plans`. A book or group plan can never be offered to, or read for, a business, and no business code changed. My Books prices are for 1 or 12 months; Cooperatives prices for 12.
- **Member bands:** each Cooperatives plan is a member band, with its `members` limit as the top of the band. The owner adds, edits and prices bands in Admin. A group's suggested plan is the smallest band that fits its member count.
- Entitlements are worked out for one of three subscribers:
  - a **tenant** (unchanged);
  - a **user**, for My Books, via `user_plans` (no row: the default My Books plan);
  - a **group**, via the group's subscription.
- **Limits are counted and enforced in the API** with the existing error code (`PLAN_LIMIT`, 402). The screen says which limit was reached and when it resets.
- **The upgrade flow** (request, offer, terms, evidence, two-person approval) is extended for groups in CO12, so groups pay the same way businesses do.

### Feature switch for the pilot

- `user_features (user_id, feature, enabled, reason, changed_by_staff_id)`.
- Features `my_books` and `cooperatives` are off by default. Staff turn them on per person in the Admin portal.
- A group created by a switched-on person works for all its members, including members' statement links.
- At launch, a default changes from off to on. No code change is needed.
