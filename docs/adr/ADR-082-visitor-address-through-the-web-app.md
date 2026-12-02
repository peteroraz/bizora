# ADR-082: The API sees each visitor's own address through the web app

## Status

Accepted on 2 Dec 2026. Closes security review S-3 once checked on staging. Builds on ADR-037 (admin portal) and the sign-in limits in `deployment.md`.

## Context

Phones and browsers call `/api/...` on the web app, which passes the call on to the API (a Next.js rewrite). On Cloud Run the path is:

browser → Google front end → web app → Google front end → API

Each Google front end adds the address it was called from to the end of `X-Forwarded-For`. The Next.js rewrite passes the header on unchanged and adds nothing. So a call through the web app reaches the API as `[anything the browser wrote], visitor, web server`, and a direct call as `[anything the caller wrote], caller`.

With `trust proxy` at 1 hop, Express read the last entry. For calls through the web app that is the web server's address, the same for every visitor. Sign-in limits (20 a minute per address) were therefore shared by everyone: one person guessing passwords, or a busy hour, could lock every shop out of sign-in. Audit records also showed the web server's address instead of the person's.

Reading 2 hops instead would fix the web path but break the direct path: anyone calling the API's own address could put any address there and get a fresh allowance on every try.

## Decision

- The web and admin apps add a header, `x-bizora-web-proxy`, holding a shared secret (`WEB_PROXY_SECRET`) to every `/api` call they pass on. Their middleware removes any copy sent by the browser first.
- The API (`common/client-address.ts`) checks the secret in constant time and removes the header before anything logs the request. When it matches, the address is read one entry further back than `TRUST_PROXY_HOPS`; otherwise as before. Anything that is not an address, or a chain shorter than expected, falls back to the last entry.
- The result replaces `request.ip`, so sign-in limits, audit records and logs all use it without other changes.
- `GET /api/v1/meta/address` (not cached) shows the address the API sees and whether the call came through the web app, so the setting can be checked from real phones. It shows callers only their own address.
- Terraform makes the secret (48 random characters, in Secret Manager and in state like the database password) and gives it to the api, web and admin services. Nothing else needs it.
- `scripts/pilot-readiness-check.ts` checks that calls through the web app are recognised.

## Consequences

- One limit per visitor, not per web server. A forged `X-Forwarded-For` still gives no fresh allowance, through the web app or directly.
- If the secret is missing or differs, the API behaves exactly as before (no outage, but limits are shared again). The readiness check and `/api/v1/meta/address` show it.
- Calls made by the web server itself (public receipts, storefront pages) still come from the web server's address. None of them are rate-limited per address.
- Changing the secret: taint `random_password.web_proxy` and apply, then deploy so all three services read the new version. Until all three restart, some calls are read as direct.
- If a load balancer is added in front of Cloud Run, `TRUST_PROXY_HOPS` still counts the hops in front of the API, as before.
