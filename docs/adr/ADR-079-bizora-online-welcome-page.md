# ADR-079: Bizora Online welcome page, order list, search and prices switch

## Status

Accepted on 1 Dec 2026. Builds on ADR-078 (the storefront). Enquiries come next, in their own change.

## Context

Owners asked for:
- a welcome page at their link, with up to 6 photos they choose and one big button into their goods and services;
- prices to be optional;
- a way to add all their items at once;
- search and filters for customers.

We also wanted the storefront to make owners proud to share it, and to bring Bizora new owners. Comparable products (WhatsApp catalogues, Bumpa, Catlog, Take App, Paystack Storefront) let customers send one order with several items. Ours only had a WhatsApp message per item.

## Decision

### Pages
- `/<handle>` is now the **welcome page** while the storefront is online:
  - the owner's photos slide across the top, full width;
  - one big button in the business's colour reads "Welcome to {name}", with "Tap to see our goods and services" under it;
  - under the button: the line for customers, hours, the address with a Directions link, WhatsApp and Call, then short rows of **Deals**, **New in** and **Featured**, and a button to see everything. Visitors who don't tap still see goods.
- The goods and services move to `/<handle>/shop`. Item pages stay at `/<handle>/p/<slug>`, so links already shared keep working. Their back link now goes to the goods page.
- Without welcome photos, the first item photos are used (featured first). Without those, the business's colour.
- The slideshow moves every 5 seconds. It stops once someone touches it, never moves for people who asked their phone for less motion, and pauses while the tab is hidden.

### Welcome photos
- Table `online_home_photos` (migration 0059): up to 6 per storefront, ordered, kept in the database like product photos.
- Same checks as product photos: JPEG or PNG, at most 600 KB and 1600 px. They must also be at least 320 px on each side, because they show wide.
- Owners add, remove and choose which shows first. Every change is in the activity log.
- The public route serves a photo only while its storefront is live, with a 10-minute cache like product photos (ADR-078 addendum). The owner has their own route, so they see photos before going online.

### Prices switch
- `online_settings.show_prices`, on by default. When off, every item shows "Ask for price" (the public answer carries no price at all). Items hidden on their own stay hidden.

### Add all
- `POST /api/v1/online/listings/add-all` with an optional search and a kind (all, products, services, typed items). It adds everything not yet listed, up to 2,000 at a time, with the same starting choices as adding one item.
- Slugs stay unique, one Add all runs at a time per business, and it is logged once with the count.
- The owner confirms first ("Add all 12 to your storefront?").

### Search and filter
- A search box and group chips on the goods page. Items are already on the page, so filtering only shows or hides them: instant, and works on a slow connection.
- Search matches the name, group and description. Group headings with nothing left under them hide too.

### Order list
- Customers tap **Add to my list** on items and change quantities. **Send my list** opens WhatsApp with one message: each line with its quantity and price, and the total when every item has a price.
- The list is kept only in the customer's browser, per storefront. Nothing reaches Bizora: no account, no cookie, no order record. The business confirms prices, stock and delivery in the chat.
- Items out of stock can't be added. Without a WhatsApp number, there is no list.

### Promotions and the footer
- Public items carry `promoEnds`, and the storefront carries the business's own `today`, so cards say "Ends today", "Ends tomorrow" or "Ends in 3 days" within a week. The allow-list test includes the new field.
- Every storefront ends with "This shop page was made with Bizora" and **Get your free shop page**, which links to sign-up with `?from=storefront`. No tracking.

### Size
- The new public parts load only on storefront pages. The list's dialog loads when opened. Quick sale is unchanged.

## Consequences

- Shared links to `/<handle>` open the welcome page; the goods are one tap away, and also visible in the rows under it.
- The sitemap adds `/<handle>/shop`.
- Not done here:
  - enquiry forms (next change);
  - the shop QR poster and the storefront link on receipts (a separate change);
  - "Open now", which needs hours as times rather than words (release 3).
