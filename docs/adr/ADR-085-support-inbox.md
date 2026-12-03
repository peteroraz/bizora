# ADR-085: The support inbox: reports from the app, cases, notes and tags

## Status

Accepted on 3 Dec 2026 (patch 1a, from the owner's request of 3 Dec). Builds on ADR-037 and ADR-039 (Admin portal), ADR-071 (suspension) and ADR-016 (notifications). Patch 1b adds support codes, a business timeline, a Needs attention list and email delivery.

## Context

During UAT, traders' problems arrive in a WhatsApp group with no context: which business, which phone, which screen, whether it was offline. Nothing records what support did about it, and nobody owns a problem.

## Decision

### In the app
- **Account menu › Help and report a problem** opens Help. Anyone signed in to a business can use it, any role, in Shop mode too.
- They choose **Something is wrong** or **An idea**, write up to 1,000 characters, and may add a screenshot (shrunk on the phone, checked on the server to be a real JPEG or PNG, at most 600 KB).
- The app adds the screen they came from (a path in the app, never a query string), whether the phone is online, and how many items wait to send. The server adds the person, role, shop and browser. The form says what support will see, and warns that a screenshot can show their records.
- **Your reports** lists their own reports in this business (never anyone else's), the case reference (C-1042), its status (Received, Waiting for you, Solved) and support's replies.
- 10 reports a person a day.
- Reporting works when the business is suspended and when the shop is locked: the only route opened in those allow-lists, and it records nothing in the business.

### In the Admin portal
- **Inbox**: every case, newest activity first, filtered by Open, Waiting, Solved or All, and **Only mine**. It shows open, waiting and unassigned counts.
- **A case**: what the trader sent with its details, the screenshot (opened in a new tab, each look in the Staff log), notes for staff, and **replies to the trader**. A reply reaches whoever reported it as a notification ("Bizora support replied about C-1042: …"), so as a phone alert too, and shows under Your reports. A case opened by staff has no reporter, so it can only take notes.
- Status (Open, Waiting for the trader, Solved) and who has it, picked from staff who can work on cases.
- **Support panel on each business**: tags (up to 20, letters, numbers, spaces and dashes), shared notes, its cases, and **Open a case** (for a call or a WhatsApp chat).
- Businesses can be found by tag (`GET /api/admin/v1/tags/:tag`).

### Who can do what
| Ability | Roles |
| --- | --- |
| `cases.read`: inbox, cases, notes, tags | super admin, support, operations, viewer |
| `cases.act`: change, note, reply, tag, open screenshots | super admin, support, operations |

Finance sees none of it. Every change is in the Staff log (`case.opened`, `case.updated`, `case.noted`, `case.replied`, `case.screenshot_viewed`, `business.noted`, `business.tagged`, `business.untagged`).

### Records
Migration 0063: `support_cases` (with a number for people), `support_reports` (with the optional screenshot), `support_notes` (on a case or a business; `to_trader` only on a case), `business_tags`. Notes are never edited or deleted.

## Consequences

- Support sees each problem with its context and owns it until solved; traders see that someone is on it.
- Screenshots may show a business's records. Traders choose to send them; support opens them only with `cases.act`, and every look is logged.
- No chat yet: one reply at a time, and the trader answers by reporting again. In-app chat stays in Release 3 of the Admin portal plan.
- Reports are kept with the business; they are part of what Bizora holds about it.
