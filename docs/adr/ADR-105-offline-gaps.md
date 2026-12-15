# ADR-105: The app opens, shows and locks with no network

## Status

Accepted on 15 Dec 2026. Fixes the offline review of 13 Dec. Builds on:
- ADR-012 (the outbox) and ADR-015 (the service worker);
- ADR-040 (offline voice and saved names), ADR-044 (offline hardening) and ADR-064 (offline stock work).

Replaces ADR-015's rule that API answers are never cached. No migration.

## Context

A review with the network cut found that recording worked, but opening did not:

1. **Reopening from the Home Screen icon** showed "No network: this screen has not been saved". A screen was saved only when loaded whole. Screens reached by tapping, including Home after signing in, never were. Only New sale saved itself.
2. **Shop phones:**
   - Lock or auto-lock with no network wiped the saved screens and lists, then waited on the sign-out request. That failed, so the phone stayed unlocked and signed in.
   - The PIN screen stayed on "Loading…" for ever.
3. **Screens built to record offline could not be opened offline:**
   - a product's page, New product, Stock counts and a debtor's page;
   - Record a delivery had no offline saving at all.
4. **A weak network:**
   - requests had no time limit, so a sale could wait for ever with no message, and sync stayed stuck until the app was reopened;
   - saved screens waited for the network before showing.
5. **More screens never opened offline:** the Customers list, a customer's page, Debtors, Money and Notifications. Even when one opened, the figures it reads came from the network only.
6. **Saved copies piled up:** each tap saved another copy under a new address (`?_rsc=…`).
7. **Customer names on the phone** were refreshed only every 6 hours, and only from New sale. A customer added on this phone with a network was missing offline until then.
8. **The help article** said more worked offline than did.

## Decision

### Screens (service worker v4, `public/sw.js`)

- **Which screens are kept:**
  - the main screens: Home, Sales, New sale, Stock, New product, Stock counts, Delivery with charges, Customers, Add a customer, Debtors, Money, Notifications and the PIN screen;
  - the page of a product, customer, debtor or sale.
- **One copy per screen,** whatever its search (`?q=`, `?_rsc=`). The screens read their search themselves.
- **The app asks for screens to be saved** ("warm"):
  - on each app open, the main screens this person's role uses (`lib/offline/screens.ts`);
  - after each screen opened, that screen.
  - The worker fetches the whole page and the built files it names. A screen never opened on this phone can still run offline.
  - A screen saved in the last 6 hours is not fetched again, to spare data. A screen holds no figures, and it is refreshed whenever it is opened with a network.
- **A tap with no network fails at once.** The app then opens the whole page, which comes from the saved copy. A tap's own answer is never kept: it depends on where the tap came from.
- **A screen not kept** shows "No network", with links to Home and New sale.

### Figures (answers from the API)

- **What is kept:** GET answers to `/api/v1/*` that the screens read, with these exceptions:
  - sign-in and devices (`/api/v1/auth/me` is kept, so Home can greet the person);
  - downloads;
  - sync and alerts;
  - AI and photo reads;
  - public pages;
  - support;
  - the product and customer lists, which the phone already keeps in its own store.
- Only JSON answers that succeeded are kept, at most 300, oldest out first.
- **A saved answer is marked** with the header `x-bukzora-saved-at`. `api()` raises an event for each answer, and the app shows a note while saved answers are on screen: "The network is not answering. You are seeing what this phone saved at…". Figures there can be out of date, and the note says so.

### A weak network

- **The service worker waits** at most 5 seconds for a screen and 8 for an answer when it has a saved copy, then uses the copy.
- **After the network fails outright,** saved copies are used at once for 20 seconds, while the network is tried in the background.
- **A slow answer is not counted as no network.** Only that answer comes from the copy, so a busy server does not show old figures for long.
- **`api()` gives up after a set time:** 20 seconds for a read, 45 seconds for other work.
  - **Sales, amount-only sales and debt payments wait only 15 seconds.** They carry their own ID, so sending one again never records it twice.
  - A time-out counts as no network (`TypeError`), so work that can wait on the phone is kept there, and sync is never stuck.
  - Work without its own ID (a stock change, a count line) keeps the longer wait. One that reached the server but timed out could be sent twice. The 45 seconds make that unlikely.

### Signing out and locking

- **`signOutEverywhere()` never throws and never waits more than 8 seconds.** The phone forgets at once:
  - saved screens and answers;
  - saved lists;
  - alerts.
- **If the server could not be told,** a mark (`bizora.sign-out-pending`) is kept, and signing out finishes when the network is back:
  - the next app screen (the shell) ends that sign-in first;
  - so does the PIN screen;
  - the screen meanwhile says "Finishing signing out…".
- **A locked shop phone** also gets a lock mark in the service worker. With no network, any app screen then opens the PIN screen. The mark goes when someone signs in again.
- **The PIN screen with no network** says that staff sign in when the network is back, and that saved work is kept. It tries again when the network returns. A PIN is checked by the server, so there is no offline sign-in.
- **Auto-lock waits for the network.** Locking with no network would stop the shop selling until the network returns, because nobody could sign in.
  - So when the 5 minutes pass with no network, the warning says the screen locks when the network is back, and it locks then if nobody has touched it.
  - **Lock** always locks at once, network or not.
  - This trades some protection on a phone left unattended with no network for a shop that keeps selling. Reverse it in `shell.tsx` (`lock()`) if the owner prefers.
- **Switching business or shop, or another person signing in,** removes the saved copies before new ones are made. The app remembers whose copies they are (`bizora.saved-for`).

### Deliveries offline

- **A new outbox type, `stock.receipt`, carries a delivery with its charges.** The server records it with the same service as online.
- **It needs the same two permissions as online** (stock in and buying). The sync registry gains `allOf` for this.
- **The delivery's ID is made on the phone,** so a resend returns the same delivery. It is dated when it reaches the server.
- **The product search on that screen** uses the products saved on the phone when there is no network.

### Customer names

- **A customer added on this phone,** online or offline, goes on the saved list at once.
- **The list is refreshed hourly,** not every 6 hours. The app does this when it opens and when the network returns, for people who can look customers up.

### Storage

- **Every saved cache has a cap,** oldest out first:
  - screens: 80;
  - answers: 300;
  - built files: 500, about two releases.
- **Taps are not saved,** so nothing piles up.
- **Older worker caches are deleted** when v4 starts. Phones save their screens again on the next app open.

## Consequences

- With a network once, the main screens open with no network.
- **A record's page opens offline only if it was opened on this phone before.** The page of a record never opened here shows "No network". Saving every record's page in advance would cost too much data.
- Money, Debtors and other screens show the phone's last figures offline. Recording on them still needs the network where it did before, except debt payments.
- Cache names keep "bizora-" (ADR-104: internal names).
- **Tests:**
  - `e2e/offline-screens.e2e.ts` covers:
    - reopening offline after a session that reached Home by tapping;
    - saved figures with the note;
    - a customer page opened by tapping;
    - Debtors and Notifications;
    - a screen not saved;
    - a delivery offline, sent once;
    - a shop phone locking offline, the PIN screen offline, and the sign-out finishing when the network is back.
  - `api.test.ts`: time-outs count as no network; the saved-copy event.
  - `customers.test.ts`: a customer added on the phone; hourly refresh.
  - `screens.test.ts`: the screens saved per role match the service worker's list.
  - `offline-work.test.ts`: a delivery sent once, with both permissions.
