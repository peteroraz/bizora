# ADR-078: Bizora Online, release 1: the storefront

## Status

Accepted on 30 Nov 2026. Builds on the business page and link name (ADR-024), product photos (sprint 7g), saved items (ADR-049) and Bizora suspensions (ADR-071). Enquiries and leads are release 2; views per item and per network are release 3.

## Context

Owners want customers to see what they sell, what it costs and whether it is in stock, and to order on WhatsApp. They want to share it on WhatsApp, Facebook, Instagram, TikTok and LinkedIn, and choose whether Google lists it.

The risk is showing customers what only the owner should see: cost, profit, stock counts, suppliers, other customers. A storefront must also stop when Bizora suspends a business or support finds it breaks the rules.

## Decision

### Address and scope

- The storefront lives at the business's existing link: `/<handle>`. Item pages are at `/<handle>/p/<slug>`. When the storefront is offline, `/<handle>` shows the business page as before (ADR-024).
- One storefront per business. The link name belongs to the company, so in release 1 only one business of a company can be online at a time. Going online refuses with `OTHER_BUSINESS_ONLINE` when another one is.
- Going online needs at least one item (`NOTHING_LISTED`).

### What the owner controls (`online.manage`)

- New permission `online.manage`, for owners and administrators only (migration 0057).
- `online_settings` per business: online or not, one line for customers, a WhatsApp number (or the business phone), opening hours in words, show the phone or not, **Show my storefront on Google** (off by default).
- `online_listings`: one row per product, service or remembered typed item that is shown, each with:
  - a slug from its name, unique in the business (`rice-50kg`, `rice-50kg-2`);
  - words for customers and a group name;
  - price: show my price, ask for price, or do not show a price. An item with no price on record shows "Ask for price";
  - stock: In stock / Few left / Out of stock, or "ask if available". Untracked products and typed items always ask. Services show no stock line;
  - featured, new until a date, and a promotion with optional dates.
- Every change is in the business's activity log (`online.published`, `online.unpublished`, `online.settings_changed`, `online.listed`, `online.listing_changed`, `online.unlisted`).
- The owner's screen is `/app/online`, a menu item of its own. It loads separately, so Quick sale's JavaScript does not change.

### What the public sees

- Public answers are built field by field from an allow-list (`PublicStorefront`, `PublicOnlineItem`), never from internal product rows. No cost, stock count, supplier, customer or internal id reaches the public. The API test checks the exact item fields and searches the response for those words and ids.
- Stock shows only as words. "Few left" means at or below the product's low-stock level, or 3 units when it has none. Stock is summed over the business's open shops.
- A storefront answers only while it is online, not taken down, and the business is not suspended. Otherwise its pages, item pages, photos and sitemap entry are not found.
- Photos are served only for products listed on a live storefront. Their address carries a short version of the photo's hash, so a changed photo gets a new address and old ones can be cached.

### Photos and pictures

- Photos stay in the database. Next's image optimiser makes the smaller copies (widths 256 to 1080, WebP) and keeps them for a day. Only `/api/v1/public/storefronts/**` may be resized. No new storage service.
- Share pictures (square 1080×1080, story 1080×1920, and the link preview 1200×630) are drawn on the server from what the storefront shows. They use Noto Sans, kept in `apps/web/assets/fonts` under the SIL Open Font License, because the default font has no ₦. Drawing a picture never fetches anything from another site.
- Prices on storefronts and pictures drop ".00" when the amount is whole ("₦75,000"). The app itself is unchanged.

### Sharing

- WhatsApp, Facebook and LinkedIn open their own share pages. Instagram and TikTok cannot be posted to from a website, so they get the picture to download, the link to copy and three steps. There is also Copy link, and More (the phone's own share sheet) where the browser has it.
- Each shared link carries `?via=<network>` for counting in release 3. No cookies, no pixels, no third-party scripts.

### Search engines

- Pages ask not to be listed (`noindex`) unless the owner turned on Show my storefront on Google.
- `/sitemap.xml` lists only those storefronts and their items. `/robots.txt` keeps search engines out of the app, the API and receipt links.

### Bizora support

- New support ability `storefront.take_down` (super admin, support, operations). Taking a storefront down or putting it back needs a reason. It is kept in the staff log and the business's log, and the owner is notified with the reason, since it tells them what to fix. The business keeps selling.
- While taken down, the owner cannot go online again (`TAKEN_DOWN`). Only support can put it back.

### Rate limits

Public storefront reads are not rate limited per caller. The web server and its image optimiser read them for every visitor, so a limit per address would throttle all visitors together. They are cached instead (60 seconds for pages, a day for photos). Writes from the public (enquiries) come in release 2 with their own limits.

## Consequences

- Owners can put items online and share them without exposing anything internal. Tests cover permissions, the field allow-list, one business per company, suspension, takedown, the sitemap switch, photos only for listed products, and tenant isolation (the matrix now includes listings).
- A storefront reflects price and stock changes within about a minute.
- Release 2 adds enquiries and leads on top of these listings. Release 3 adds counts per item and network from `?via=`, opening hours per shop, and revenue from Bizora Online.
- Phone push alerts need VAPID secrets and are a separate change.

## Addendum, 1 Dec 2026: review follow-ups

- **Photos stop soon after a takedown.** The photo route and Next's image optimiser now keep photos for 10 minutes, not a day. Before, resized copies could still be opened for up to 24 hours after a takedown, a suspension or an item's removal. A photo's address still changes when the photo changes.
- **Items no longer sold are fully gone.** Their photos are no longer served, and they are left out of the sitemap, which had listed pages that no longer exist. Photos of services are not served either, matching the storefront, which shows none.
- **Links use the site's configured address.** The web server now gets `PUBLIC_WEB_ORIGIN` from Terraform, the same value the API gets. Storefront links, share pictures and the sitemap use it, so a forged `X-Forwarded-Host` header cannot put another site's address in them. Without it (on a developer's machine) the request's own `Host` is used, never the forwarded one. Until `terraform apply` adds the variable on staging, links use the `Host` that Cloud Run receives, which is the real address.
- Still to do with release 2: a rate limit for callers of the public storefront API other than the web server.

## Addendum, 1 Dec 2026: Bizora Online in the side menu

The menu shows only the items each business keeps in its list (Settings › Setup, `visible_modules`). Bizora Online was added to the menu but not to that list (`TRADER_MODULES`), so no business showed it and owners could not turn it on; the e2e test had opened the screen by its address. It is now in the list, new businesses get it, and migration 0058 adds it to every existing business. Owners can still hide it in Settings › Setup, and only people with `online.manage` see it. The e2e test now opens it from the side menu.
