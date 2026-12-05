# ADR-091: Pictures of any size, shrunk on the phone

## Status

Accepted on 5 Dec 2026. Builds on ADR-018 (AI capture), ADR-033 (product photos), ADR-079 (online welcome photos), ADR-085 (support reports) and ADR-087 (payment proof).

## Context

Owners reported that most pictures they uploaded were refused as too large. Three causes were found:

- **Online welcome photos and support screenshots** were shrunk on the phone to 1280 pixels, usually 150–300 KB, but their routes kept the API's default 100 KB request limit. A real photo was refused with "This is too big to send" almost every time.
  - The tests used tiny made-up pictures, so they never saw this.
- **Product photos** were saved once at one quality. A detailed photo could still be over the 600 KB the server takes, and nothing tried again smaller.
- **Payment proof** in the admin portal was sent as picked. Phone photos of transfer slips are 2–4 MB, and the limit is 1 MB.

## Decision

- **One shrinker for every picture**, `@bizora/ui/picture`, used by the business app and the admin portal.
  - It reads any picture the phone can open: as a bitmap where it can, else through an image.
  - It draws it at most a set number of pixels on the longest side and saves it as a JPEG. See-through parts become white.
  - If it is still over the size allowed, it tries lower quality (0.82, 0.70, 0.58), then a quarter smaller, down to a smallest side.
  - Saving it again also drops what the camera wrote into the file, such as where the photo was taken.

| Picture | Longest side | At most | Server takes |
|---|---|---|---|
| Product and online welcome photos | 1,280 px | 560 KB | 600 KB, 1,600 px |
| Support screenshots | 1,600 px | 560 KB | 600 KB |
| Photos and scans for Bizora AI | 2,000 px (not below 1,000) | 2.5 MB | 8 MB a file |
| Payment proof (admin) | 2,000 px (not below 800) | 900 KB | 1 MB |

- **Request limits match what each route takes.** Product photos, online welcome photos and support reports accept 1 MB requests: a 600 KB picture in base64 is about 800 KB. Larger pictures are still refused by the services, in plain words.
- **The server still checks every picture** (size, pixels, type). The phone shrinking is for speed and data, not trust.
- **PDFs** (payment proof) cannot be shrunk on the phone and must already be under 1 MB.
- Logos keep their own preparation (ADR-021), which keeps see-through PNGs.

### Not chosen: shrinking on the server

- The server could take the original photo and shrink it.
- But the trader would still send 3–12 MB over a slow, paid mobile network. The API would need much larger request limits, and memory for decoding.
- Shrinking on the phone sends 5–10 times less.

## Consequences

- A photo straight from the camera works on every picture screen, also on slow networks.
- A picture the phone cannot open (for example HEIC on some Android browsers) is still refused, with a message to take the photo with the camera or save it as a JPEG first.
- The e2e tests now use a full-size 4,000 × 3,000 photo of several MB for product photos, welcome photos, support reports and payment proof.
