# ADR-103: What the Free plan shows: photos and online items

## Status

Accepted on 12 Dec 2026. Builds on plans and limits (ADR-087), product photos (ADR-033), Bizora Online (ADR-078, ADR-079) and financial reports (ADR-100).

## Context

On 12 Dec the owner asked to limit the Free plan to:
- **2 pictures a product**;
- **2 pictures for the online shop**: the welcome page photos;
- **5 products shown online at a time**.

Until now every plan allowed 5 photos a product, 6 welcome photos and any number of items online. Free businesses already on staging may have more than the new numbers.

While building this, a gap in ADR-100 showed up. The owner chose Free to have the profit and loss report only. The paid reports check the plan feature `advanced_reports`, which the stored Free plan still had switched on. So Free businesses could open every report. Its test had switched the feature off by hand, so the stored plan was never checked.

## Decision

### Three new plan numbers
Plans get three optional numbers. Absent means the most there is.

| Number | Free | Paid plans |
|---|---|---|
| `max_photos_per_product` | 2 | 5 |
| `max_home_photos` | 2 | 6 |
| `max_online_items` | 5 | no limit |

`planShowLimits()` in contracts turns a plan's numbers into what it shows.

Migration 0073 sets them on the Free plan. The same migration switches `advanced_reports` off for Free.

In the Admin portal, **Plans** shows the three numbers and lets staff change them. A plan edit that leaves them out keeps them, so saving a plan never drops a limit by accident.

### Adding is refused at the limit
On a plan with a lower number, Bizora refuses to add past it, with `PLAN_LIMIT` (402) and a plain message:
- a third photo: "Your Free plan allows 2 photos a product. Remove one, or upgrade to add up to 5."
- a third welcome photo: the same, for welcome-page photos (up to 6 on paid plans);
- a sixth item online: "Your Free plan shows 5 items online at a time. Remove one, or upgrade to show more."

**Add all** adds only as many items as there is room for, in A–Z order, and says so. Adding one item and Add all take the same lock, so two phones cannot both add the last place.

### Nothing is deleted
Photos and items over the numbers, from before the limit or from a plan that ended, stay saved.

**What the storefront shows:**
- the first 5 items still sold, in the owner's order;
- the first 2 photos of each;
- the first 2 welcome photos.

**What is held back:**
- Hidden items have no page.
- They cannot be ordered.
- They are left out of the sitemap.
- Hidden photos are not served.

On a paid plan, everything shows again.

**What the owner sees:**
- On the Online screen, a hidden item is marked **Not shown on your plan**, and a hidden welcome photo **Not shown on your plan**.
- A line says what the plan shows. When full, **Add items** is off and the line links to Settings › Plan.
- The product's Photos card says the same, with **See plans**.
- To choose which items show, the owner removes or reorders them.

Inside the app, staff still see every photo of a product: the limit is about what shows online.

### Where the numbers are told
- **Settings › Plan** lists photos a product, welcome page photos, and items online at a time.
- The public **pricing** section lists "Photos a product: 2" and "Items on your online page: 5" for Free.
- Help articles explain them:
  - Your plan and upgrading;
  - Bizora Online;
  - A product's page.

## Consequences

- Free stays useful online (a small shop window), while bigger catalogues and galleries need a paid plan.
- An owner who drops to Free loses nothing. The page shows less until they upgrade or remove items.
- Each storefront visit, and each photo it serves, reads the plan once more. This is small next to the page itself.
- The sitemap reads each listed storefront's plan; with thousands of storefronts this may need caching.
- Free businesses on staging now get only the profit and loss report, as the owner chose for ADR-100.
