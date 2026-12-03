# ADR-084: The Free plan

## Status

Accepted on 3 Dec 2026, from the owner's request of the same day. Replaces the "no plan limits" part of ADR-033; the rest of ADR-033 (reads counted per shop, photos, voice) stands. Paid plans and upgrades follow in a separate plan (manual upgrade requests, no payment gateway).

## Context

Since 19 Nov every business was on Starter with practically no limits (1,000 shops, 10,000 staff, 1,000 shop phones, 100 photo and voice reads a shop a day). The owner set the numbers a free business should get.

## Decision

- A new plan, **Free**: 2 shops, 1 staff besides the owner, 1 shop phone (Shop mode), 5 photo and voice reads a shop a day. All features stay on; switching features per plan comes with paid plans.
- Every new business starts on Free (`DEFAULT_PLAN_CODE` defaults to `free`).
- Every business on Starter moves to Free (migration 0062). Businesses moved to Business by hand stay there.
- Anyone already over a number keeps what they have: staff stay, shops stay open, shop phones keep working. Only adding more is refused, with a message that says how many the plan allows and to ask Bizora support to raise it.
- Numbers set for one business in the Admin portal (Limits) still win over the plan, so support can raise a UAT shop or a business waiting for a paid plan.
- The service-wide cap on reads (`AI_DAILY_CAPTURE_LIMIT`) still applies on top.
- Tests and e2e keep running on the unlimited Business plan, as before; `free-plan.test.ts` checks Free itself.

## Consequences

- UAT shops with more than 2 shops, 1 staff or 1 shop phone keep working but cannot add more until support raises their numbers in the Admin portal.
- The Admin portal's Limits table shows the Free numbers in its Plan column.
- Starter and Business stay as unlimited plans for now; paid plans will replace them.
