# ADR-087: Plans, payments and subscriptions (sold by hand)

## Status

Accepted on 3 Dec 2026 (patch 2a, from the owner's request of 3 Dec). Builds on ADR-084 (Free plan), ADR-039 (limits and overrides) and ADR-037 (every admin action asks why). Patches 2b (upgrade requests, offers, bank details, receipt) and 2c (reminders, ended banner, payments report) follow.

## Context

Bizora will charge traders, but not through a payment gateway yet. A trader pays by transfer, cash or POS; Bizora staff confirm it and switch a plan on for some months. The owner wants to:
- decide what each plan allows and costs, and turn paid features off on Free when charging starts;
- keep a clear record of every payment and every plan period;
- have plans end on their date without anyone acting, and be switched on by hand after payment.

## Decision

### Plans
- `plans` gains `kind` (`free`, `paid`, `internal`), a description and `retired`. Free is the plan every business returns to and cannot be retired. The old `starter` and `business` codes become **internal** (unlimited, not sold) so existing data keeps working.
- Two example paid plans are seeded with no prices: **Growth** (5 shops, 5 staff, 3 shop phones, 30 reads a day) and **Business** (20/50/20/100). The owner sets the prices in Admin › Plans.
- Prices live in `plan_prices` per length (1, 3, 6 or 12 months) in kobo (bigint). A length with no price is not for sale.
- **Paid features** are switches in a plan's `features`: `ai` (photo and voice reads), `online` (Bizora Online) and `whatsapp_automation` (sending receipts, invoices, statements and debt reminders on WhatsApp). **Free keeps all three on for now**; the owner switches them off on Free when ready to charge.
- Always free, on every plan: selling, stock, debtors, offline sales, voice sales, phone alerts, staff invitations, storefront order lists. A plan never blocks a sale.

### Payments and subscriptions
- `billing_payments`: amount (bigint kobo), method, bank reference, the day paid, a note, an optional proof (photo or PDF, at most 1 MB, checked by its bytes) and who recorded it. Numbered `P-<n>`.
- `subscriptions`: a plan for a business from `starts_on` to `ends_on` (both whole days in the business's time zone), paid by one payment (used once) or given as **free time** with a reason. The plan's numbers and features are **copied** in, so changing a plan later never changes what someone already paid for.
- A plan starts today or the day after the current one ends. Months are counted by Postgres (`+ n months - 1 day`). Plan changes for one business are serialised with a row lock.
- Nothing is edited or deleted. A payment entered by mistake is **voided** with a reason (refused while it pays for a plan); a plan is **ended early** with a reason. Every action is in the Staff log (`plan.*`, `billing.*`), including opening a proof.
- `limit_overrides` (ADR-039) still win over the plan. There is no per-business feature switch: use free time.

### Plan in force
Worked out on each request from dates, so a plan **ends by itself** on the day after `ends_on` with no timer (Cloud Run gives no CPU between requests): a subscription covering today in the business's time zone, not ended early, else the business's base plan (normally Free).

### Where the switches bite
- `online`: the storefront and enquiries answer "not found", and the owner cannot put the shop online (`PLAN_FEATURE`, 402). The owner's own switch stays as they left it, so the shop returns when a plan with Online starts.
- `ai`: photo and voice reads are hidden and refused.
- `whatsapp_automation`: sale and debtor screens get `allowed: false` and the app hides the WhatsApp send links. WhatsApp links are built in the app (wa.me), so this is **app-level gating only**; the PDF, its link and plain chat links stay free.

### Who
- `plans.read`: every admin role. `plans.manage`, `billing.read`, `billing.manage`: super admin and Finance.
- The owner (and anyone with business settings) sees Settings › Plan: the plan, end date, days left, numbers in use, features, and their own periods and payments. Staff names and notes are not shown.

## Consequences
- Charging starts with no code change: set prices, then switch paid features off on Free.
- Reminders before a plan ends, upgrade requests and a payments report need patches 2b and 2c.
- WhatsApp gating can be worked around by a trader typing a link by hand; that is accepted.
