# ADR-139: Search engines list Bukzora and its storefronts, only at the real address

## Status

Accepted on 31 Dec 2026, the day production went live (ADR-138). The owner turned on "Show my storefront on Google" for VIGOTECH, and asked for Bukzora to appear on Google and other search engines, well optimized.

## Context

Storefronts already chose whether search engines may list them (ADR-078), with a sitemap and robots.txt. But:
- the front page was missing from the sitemap, and its title was just "Bukzora";
- no page described itself in schema.org's format, so Google couldn't show prices, stock or shop details in results;
- the same pages answer on Cloud Run's run.app addresses, and on staging, which still let search engines in after the move;
- pages named whatever address the visitor came in on as their own.

All of this risked Google splitting a page's ranking between copies, or listing the wrong one.

## Decision

- **Only the real address is listed.** The web app answers with `X-Robots-Tag: noindex, nofollow` when:
  - the request's host isn't the host of `PUBLIC_WEB_ORIGIN` (the run.app copies);
  - or Bukzora has moved (`BUKZORA_MOVED_TO`, the old staging address).

  Once moved, the old address's robots.txt also disallows everything, and its redirects of shared links are **308** (permanent), so search engines move them to production.
- **Pages name the real address.** `metadataBase` is the site's own address (`PUBLIC_WEB_ORIGIN`), so canonical links and preview pictures always point there.
- **The front page:**
  - is in the sitemap (with the Terms and the privacy notice);
  - has the title "Bukzora: sales, stock and books for your shop, on your phone", a description, and a canonical link;
  - describes Bukzora as an `Organization` and a `WebSite`.
- **Storefronts**, only when the owner lets Google list them (ADR-078):
  - the welcome page describes a `Store`, with only what the page already shows (name, address, phone, logo, currency, the catalogue's address);
  - each item is a `Product` (or a `Service`) with its photos. Its `Offer` carries the price only when the page shows it (price mode "price"), as a plain decimal worked out from minor units without JavaScript numbers. Stock is given as in stock, limited, or out of stock.
- The structured data is a JSON `<script type="application/ld+json">`, with `<` written as `\u003c` so nothing a business typed can end the script. It carries the page's nonce.
- No search-console code in the app: the owner verifies `baseportals.app` as a Domain property in Google Search Console with a DNS record, and imports it into Bing Webmaster Tools.

## Not in this step

- An `ItemList` on the catalogue page, reviews and ratings: none exist yet.
- Opening hours in schema.org's format: the hours are free text today.
- Front-page wording in Pidgin: the public pages are English (ADR-101).

## Tests

- Web `search-engines.test.ts`:
  - which addresses may be listed;
  - prices as decimals (including amounts beyond JavaScript numbers);
  - script-ending text kept out;
  - the store with only what it shows;
  - the item's price and stock only when shown, and services.
- E2e `online-storefront`: the sitemap lists the front page; an item page carries a `Product` with price ₦40,000.00 and in stock.
