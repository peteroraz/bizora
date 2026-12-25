# ADR-128: Receipts with no network in My Books

## Status

Accepted on 25 Dec 2026. From ADR-116, where keeping receipt files on the phone to read later was left open, and the My Books roadmap, where it comes before the pilot. Builds on ADR-115 (records with no network), ADR-116 (receipts and spoken records), ADR-118 (proof on records) and ADR-125 (screen lock). No migration and no API change.

## Context

People in the pilot often have a receipt in hand, or in their bank app, when the network is down. Until now, Upload receipt said "This needs the network" and the receipt was gone from Bukzora. They had to remember to come back, or type the record without it.

## Decision

### Kept on the phone

- With no network (the upload fails, or the phone says it is offline), Upload receipt keeps the file on this phone. It goes in the My Books storage that already holds waiting records (IndexedDB `bukzora-books`, now version 2, with a `receipts` store). Then it goes back to the book.
- The size limit (10 MB) is checked first, so a file that could never be uploaded is never kept.
- Each receipt belongs to the person who chose it. Only theirs are shown and handled while they are signed in.

### Uploaded and read when the network is back

- The sync starts with My Books, like the records sync. It runs when the network comes back, when the app comes back to the front, and every 30 seconds. One tab at a time (Web Locks), so a receipt is never uploaded twice at once.
- The steps, oldest first:
  1. **Waiting for network:** the file is on the phone.
  2. Uploaded to the book's private evidence; the file is then dropped from the phone.
  3. Read, as when someone uploads online.
  4. **Ready to check.**
- The same receipt reads, AI credits and "used before" notice apply as online.
- **Waits, without failing:**
  - no network;
  - signed out (401);
  - a locked screen (423);
  - too many requests (408, 425, 429);
  - the day's reads or the AI credits used up (402).

  While a receipt waits to be read, it shows **Not read yet** with the reason. The person can tap **Type it yourself** to type the record with the receipt attached.
- **Bukzora's side failed** (the AI was down, 5xx): tried again later, up to 5 times. Then the receipt is ready to type, with the reason.
- **The book's answer** (reading is off, say): ready to type, with the reason.
- **The book refused the file:** it stays on the phone with the reason until the person removes it.

### Nothing goes into a book without the person

- A read receipt is never saved as a record by itself. **Check and save** opens the same filled form as online, with "Please check" marks, and the person saves it (ADR-116).
- A receipt leaves the phone only when its record is saved (online, or kept on the phone with the receipt attached) or the person taps **Remove**.
- Every change re-reads the receipt in one step, so a receipt removed in another tab is never brought back by a read finishing.

### Where people see them

- **Receipts on this phone** on the book's page and on the My Books home (with each book's name). Each receipt shows its name, when it was saved and how far it has got, with **Check and save**, **Type it yourself** or **Remove**.
- When a receipt reaches the book, the book's page reads its figures again, so the "no network" note goes.

### Screens that work with no network

A receipt goes through screens that may never have been opened, so they are saved on the phone:

- `/me/share`, which picks the book for a receipt uploaded from the home or shared from another app;
- a book's new record screen, when the book's page is opened;
- the first five books' pages and new record screens, from the My Books home.

### Also fixed (#163)

A locked screen no longer marks waiting records as refused. The same rule is used for receipts from the start.

## Tests

- Unit (`books-receipts.test.ts`):
  - kept, uploaded, read, then waiting for the person;
  - waits with no network, file and all;
  - waits to be read when the reads run out, then read without uploading again;
  - a failed read tried 5 times, then handed over;
  - a refused file kept with its reason;
  - only the person's own receipts;
  - a removed receipt not brought back;
  - shares storage with waiting records.
- E2e `my-books-offline-receipt`:
  - with no network, from a book: kept, read when the network is back, nothing in the book until **Check and save**, then saved with the receipt attached;
  - with no network, from the home: through **Which book is this for?**, then removed.
- Help: two My Books questions about receipts with no network.

## Consequences

- People can capture receipts anywhere and check them later.
- A receipt uploaded but never saved stays in the book's private evidence, with no record. That was already true for an online upload abandoned at the form.
- Spoken records still need the network: the sound is never kept (ADR-018), so it can't wait on the phone.
