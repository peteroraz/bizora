# ADR-108: Plans for My Books and Cooperatives, and the per-person pilot switch

## Status

Accepted on 16 Dec 2026. Task F3 of the My Books and Cooperatives plan. Builds on ADR-087 (plans and payments) and ADR-107 (spaces). Migration 0077.

## Context

The owner's decisions (15–16 Dec 2026):
- **My Books** is free for now. Paid plans come later, with limits on books, records per day and per book, receipt reads and voice records. **20 receipt reads and 20 voice records a day** to start, changeable in the Admin portal.
- **Cooperatives** is free for members and paid by the group, **by number of members, at a yearly price** set in the Admin portal.
- During the pilot, only chosen people see the new products.

## Decision

### Plans

- **Separate tables, not a product column on business plans:** `space_plans` and `space_plan_prices`, apart from `plans` and `plan_prices`.
  - The plan document proposed `plans.product`. Business plans are read in about ten places: entitlements, the upgrade flow, plan requests, Admin billing and limits. A product column would need a filter in each, and one miss would offer a group plan to a business.
  - Separate tables need no change to business code and make that mistake impossible. The limits are different anyway.
- **My Books:**
  - each person has the **default** My Books plan (exactly one is the default), unless staff choose another for them (`user_plans`);
  - the starting plan "My Books Free" has 5 books, 200 records a day, 100 a day in one book, 20 receipt reads, 20 voice records, 30 confirmation links a month, 5 people in a shared book, and 500 MB;
  - prices can be for 1 or 12 months.
- **Cooperatives:**
  - each plan is a **member band**, and its `members` limit is the top of the band;
  - starting bands: up to 20, 50, 100 and 300 members, with collectors, receipt reads, statement links and storage growing with size;
  - prices are **only by the year**, and start empty for the owner to set;
  - a group uses the smallest band that fits its members (`groupPlanFor`). How groups pay comes with CO12, through the existing upgrade flow.
- **Admin portal (Plans page):** two new sections under the business plans. Finance and super admins edit limits, prices, the default and retirement, with a reason, and each change is logged. Changes apply at once: these plans are not yet sold for fixed periods.

### Pilot switch

- `user_features` holds `my_books` and `cooperatives` per person. **No row means off.**
- On a person's Admin page, a new "Books and groups" section shows:
  - the switches;
  - their My Books plan;
  - the names and roles of their books and groups, never what is recorded in them.
- Operations and super admins (`limits.manage`) switch them and change the plan, with a reason, logged.
- The app reads the switches from `GET /api/v1/spaces`, which also returns the person's My Books plan and limits. The switches gate the entry points as they are built (MB1, CO1).
- Turning a product on for everyone at launch will be a small later change.

### Daily limits

- `usage_daily` counts uses per person or per space, on the day in their time zone.
- `consumeDaily` counts and checks in **one statement**, so two phones can't both take the last use. Past the limit it answers `PLAN_LIMIT` (402) in plain words. For receipt reads and voice records, the message says the person can still type the record.

## Consequences

- No business plan, limit or upgrade path changed, and their tests and e2e pass unchanged.
- **Tests:**
  - `space-plans.test.ts`:
    - the starting plans;
    - separation from business plans;
    - who may change what;
    - limits validation per product;
    - yearly-only group prices;
    - one default plan;
    - a person's plan;
    - the switch;
    - daily limits across the Lagos day boundary and under 10 simultaneous uses;
    - picking a group's band.
  - Admin e2e `space-plans.e2e.ts`: price a group plan by the year, and switch My Books on for one person.
