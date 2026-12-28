# ADR-130: Message Bukzora from My Books

## Status

Accepted on 28 Dec 2026, by owner decision, before the My Books pilot. Builds on ADR-085 (the support inbox), ADR-112 (notifications for people) and ADR-127 (help in My Books). Migration 0089.

## Context

The support inbox (ADR-085) only took reports from inside a business. People using only My Books had no way to reach Bukzora from the app. The pilot plan relies on Help, Zora and staff calls, but it also measures support questions per person, and pilot users need a way to say when something is wrong.

## Decision

### In My Books

- **Message Bukzora** at the end of the My Books Help screen (`/me/help`):
  - **Something is wrong** or **An idea**;
  - what happened, up to 1,000 characters;
  - an optional screenshot.
- When the search finds nothing, **Ask Bukzora instead** carries the question into the message.
- Sent with it, and said on screen:
  - the screen;
  - whether the phone was online;
  - how many records were waiting to send.

  Never anything from the person's books.
- **Your messages** lists what they sent, with its status and Bukzora's replies.
- A reply also arrives as a My Books notification and phone alert, "Bukzora support replied about C-12: …". It links to **Your messages**.
- Available to anyone signed in with their own account, with or without a business. Never on a shop phone.

### The case belongs to the person

- `support_cases.user_id` for a person's case; `tenant_id` for a business's. Exactly one, by a check.
- A person's report has no business and no membership. A note on a person's case has no business.
- The same checks as a trader's report: the picture must really be a picture, and 10 a day per person (`SUPPORT_REPORTS_PER_DAY`).
- A person only ever sees their own messages, and a business's list never includes them.

### In the Admin inbox

- A person's case shows "Ada Okafor (My Books)", linking to their page, instead of a business.
- The report reads "from My Books", with no role or shop.
- Notes, assigning, status, screenshots (each look logged) and replies work as for any case.
- A reply reaches the person as a My Books notification (`support.reply`, an account notification kind).
- The reply wording is now "Reply to whoever wrote", since it may not be a trader.

### API

`GET` and `POST /api/v1/me/support/reports`, the person's own, signed in with their account. Added to the isolation matrix. It shares the picture body limit with the business route.

## Tests

- API (support inbox):
  - a message from a person with no business, with a screenshot;
  - only they see it, and no business's list includes it;
  - the person sees no business's reports;
  - the inbox shows the person and no business;
  - the report has no role or shop;
  - a note stays with staff;
  - a reply shows under their messages and as a notification with its case number;
  - not signed in is refused, and so is a picture that isn't one.
- E2e `my-books-help`: no search results → **Ask Bukzora instead** → sent → shown under **Your messages** as Received.
- Help: a My Books question about contacting Bukzora.

## Consequences

- Pilot users can reach Bukzora from the app, and the team can count their questions.
- The Admin pilot measures don't count My Books messages yet. They can when the pilot shows it's needed.
