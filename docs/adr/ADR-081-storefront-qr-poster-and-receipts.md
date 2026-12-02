# ADR-081: Shop poster with a QR code, and receipts that lead to the storefront

## Status

Accepted on 1 Dec 2026. Builds on ADR-078 (storefront) and ADR-021 (branded documents).

## Context

Every sale and every customer who walks past the shop is a chance to bring people to the storefront. Customers keep receipts and invoices, and they read what is on the wall or counter. Both are free advertising, for the owner and for Bizora.

## Decision

### Receipts and invoices
- While the storefront is online (published, not taken down, business not suspended), PDF receipts and invoices end with a small QR code and "See our goods and services, and order on WhatsApp:" followed by the link. The link can be tapped in the PDF.
- Printed in black on white so it scans from shop printers and photocopies, as notices are (7f).
- The receipt web page (`/<handle>/r/<token>`) adds a **See more from {business}** button leading to the storefront, with `?via=receipt`.
- Nothing is added while the storefront is offline. The QR code is made on the server from the link alone (library `qrcode`, MIT). If it can't be made, the link is still printed.

### Shop poster
- `/<handle>/poster`: an A4 page with the business's name and logo, its line for customers, "Scan to see our goods and services", a large QR code to the storefront (`?via=poster`), the link in words, the WhatsApp number and opening hours. It has a **Print poster** button; the button doesn't print.
- Only while the storefront is online; search engines are asked not to list it.
- Owners open it from **Print my shop poster** on the Bizora Online screen.

## Consequences

- One new library in the API and web (`qrcode` and its types). The production audit is unchanged.
- `?via=receipt` and `?via=poster` mark these visits, for the counts planned in release 3.
