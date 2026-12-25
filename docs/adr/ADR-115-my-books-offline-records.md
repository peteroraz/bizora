# ADR-115: My Books, records with no network

## Status

Accepted on 18 Dec 2026. Task MB2b of the My Books and Cooperatives plan. Builds on ADR-105 (opening with no network), ADR-112 (alerts for people) and ADR-114 (records). No migration.

## Context

People keep books where the network comes and goes. After MB2, a record typed with no network failed. The plan asked for an outbox for spaces and a sync endpoint.

## Decision

### Each record goes to its own address; no new sync endpoint

- Every record already carries an id made on the phone, and `POST /api/v1/books/:spaceId/entries` saves it once however often it is sent (ADR-114). So a waiting record is sent to that same address, and the book checks it exactly as it checks a record typed online. A second endpoint would only repeat those checks.
- Only new records wait. Correcting, removing and moving need the network: the person is told, and nothing changes.

### The phone's own list, apart from the shop's

- `lib/offline/books-outbox.ts` keeps waiting records in their own IndexedDB database (`bukzora-books`), not the shop's outbox (ADR-012). A person's books are not a business's work, and the shop outbox's rules (branch, membership, refused sales kept until the server holds a copy) don't apply.
- **Ownership:** records belong to the person who made them. Only that person's are sent, and only while they are signed in. Signing out keeps them waiting; another person signing in on the phone never sends them.
- **Order:** sent oldest first. A dropped network or a passing trouble stops the round and backs off (the shop's back-off times), so later records never overtake earlier ones.
- **When it is sent:** when the network comes back, when the app returns to the front, and every 30 seconds while My Books is open.
- **Passing trouble waits:**
  - no network, a timeout, or a server error;
  - a sign-in that has run out (401);
  - the plan's daily limit (402, which resets the next day). The reason is shown on the waiting record.
- **The book's answer is kept:** any other refusal, such as an archived book or paying back more than is owed, marks the record refused, with the book's reason. It stays on the phone until the person reads it and taps **Remove from this phone**. Nothing is dropped without them seeing it.

### Screens open with no network

- **Saved screens:** the service worker now also saves `/me`, a book's page, its record form and its records (ADR-105's lists). Answers from the books API are saved like the shop's. `/api/v1/auth/account` is kept as `/auth/me` is, so My Books can greet the person; `/api/v1/me/push/` is never kept.
- **A saved copy says so:** "No network. You are seeing what this phone saved at …".
- **Waiting records on the book page:** listed above the records and not counted in the totals, with a note saying so. The My Books home counts waiting and refused records across all books.
- **After a record goes through:** the book's totals and records are read again with a `x-bukzora-fresh: 1` header. The service worker then skips its saved copy, which it otherwise trusts for 20 seconds after the network drops, and refreshes it.

## Consequences

- A record typed offline appears in the book only once it arrives. Until then it shows as waiting, on this phone only.
- A waiting record that pays back a debt is checked when it arrives. If the debt was paid meanwhile, it is refused and shown, not applied twice.
- The F6 note "offline saving for spaces" is done for records. Groups (CO1 onwards) can use the same list for their own record types.

## Amended 25 Dec 2026 (screen lock)

A locked screen (423, ADR-125) is passing trouble, like a sign-in that ran out: waiting records stay waiting and go once the person opens Bukzora. Before this, a record sent in the background while the screen was locked was marked refused, with "Bukzora is locked" as the reason.
