# ADR-111: Confirmation links

## Status

Accepted on 17 Dec 2026. Task F5 of the My Books and Cooperatives plan. Builds on ADR-107 (spaces) and ADR-109 (evidence). Migration 0080. The owner's question on 15 Dec, whether the link could record the answering device, decided what is recorded (below).

## Context

In My Books, someone who sent money asks the person who received it to confirm, by a link sent on WhatsApp. The recipient may have no account. Later, group payouts use the same links (CO7).

The answer has to carry weight in a dispute without overstating it. It is the **recipient's acknowledgement**, never "verified" and never "proof of payment".

## Decision

### The link

- **The token:** 32 random bytes. **Only its SHA-256 is stored.**
- **The link** is `https://<site>/c#<token>`.
  - The token sits after `#`, which browsers never send to a server, so no web or API log holds it.
  - The page sends it to the API in a request body.
- **What the recipient sees is frozen when the link is made** (`snapshot`):
  - the sender's name and the recipient's name as the sender typed it;
  - amount and currency, and the date;
  - the last 4 characters of the reference, and the bank.

  **No account numbers, ever.** The snapshot's SHA-256 is kept, and the answer records the hash it answered.
- **Expiry and limits:**
  - 7 days by default, 1 to 30 allowed;
  - the sender can cancel it;
  - each link counts one of the person's **confirmation links a month** (ADR-108).
- **Who makes links:** `ConfirmationsService.create` is called by the record's own module (My Books MB4, group payouts CO7), which knows the amount and date. There is no route to make a bare link.

### Answering

- **The answers:** I received it, I did not receive it, I received a different amount (and how much), or something else is wrong (and what).
- **Received or a different amount** also needs the recipient's **typed name** and a tick: "I confirm this is true. I understand my answer, the time and my device details are recorded."
- **One answer per link.** The first to arrive wins: the request moves from pending to answered in the same transaction as the insert. A database trigger refuses any change to, or deletion of, an answer.
- **Proof the answer came from the page:** the answer must carry a nonce the page got from reading the link (an HMAC of the token hash). Another site can't read that reply, so it can't submit answers through someone's browser.
- **Evidence level:**
  - *answered by link*;
  - or *answered while signed in*, when the recipient is signed in to their own Bukzora account (shop PIN sessions don't count).

### What is recorded about the device, openly

The page lists all of this before the person answers.
- **What the server sees:**
  - time;
  - network address (shown to the sender with the last part hidden);
  - browser and device (user agent and client hints);
  - language.
- **What the page sends:** screen size, time zone and browser language.
- **Seen before:** a first-party cookie, scoped to the confirmation endpoints only. It lets an acknowledgement say the browser has answered before.
- **GPS,** only if the person taps "Share my location" and their phone allows it.
- **Nothing hidden:** no fingerprinting beyond this list, and no selfie.
- **Kept apart:** device details are in their own table (`confirmation_devices`), so they can follow their own retention schedule.
- **Rough area from the address** is not filled in yet: Cloud Run gives no location header. A later task can add an IP-to-region lookup.

### Abuse

- **Rate limits** per address: 30 a minute for opening, 10 for answering, 5 for reporting.
- **Report this link** closes the link at once (`frozen`) and records the report for Bukzora staff.
- **The page** never asks for a password, PIN, code or money, and says so. It is not indexed and sends no referrer.

### Reading answers

- **Inside a book or group:** routes list a record's links and open one with its answer and device details. Reading needs `space.confirmations.read`; cancelling needs `space.confirmations.manage` (book owners, editors, contributors; group owners and treasurers).
- **Without signing in:** a link is found only **by its token's hash, as the tables' owner**. This joins the named paths in ADR-107. It returns only the frozen snapshot and the link's state.
- **The printable acknowledgement** for the sender comes with My Books' record screens (MB4).

## Consequences

- **Tests:**
  - `confirmations.test.ts`:
    - the token is stored only as a hash;
    - the snapshot holds no account numbers;
    - the cookie is scoped;
    - one answer, with the device recorded;
    - the nonce;
    - a different amount, and a signed-in answer;
    - cancelled, expired and reported links;
    - the monthly limit;
    - access only for the book's people, and row-level security;
    - IP masking.
  - The isolation matrix covers the 3 space routes.
  - e2e `confirmation-link.e2e.ts`: on a small phone, with no account, answer once, then "already answered" on reload.
- **Page size:** the plan aimed for 60 KB of JavaScript. Next.js's own shared code is about 113 KB gzipped on every page, and this page adds 15 KB, the same as other public pages.
