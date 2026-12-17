# ADR-112: Notifications and phone alerts for books and groups

## Status

Accepted on 17 Dec 2026. Task F6, the last step of Phase 1 of the My Books and Cooperatives plan. Builds on ADR-083 (phone alerts) and ADR-107 (spaces). Migration 0081.

## Context

Business notifications belong to a **membership in one business** (`notifications.tenant_id`, `membership_id`, with foreign keys), and so do phone alert subscriptions. A person with books or groups may have no business at all. Someone with a business also needs alerts from their books and groups that are not tied to whichever business they are signed in to.

The plan proposed making the business tables' columns nullable. That would touch every business notification query and its foreign keys, for no gain to businesses.

## Decision

### Separate tables

- **`account_notifications`:** a person (`user_id`), the book or group it came from, the kind, a name, data, read and alerted times.
- **`account_push_subscriptions`:** a person's phones, with up to 10 per person.

Business notifications and alerts are unchanged.

### For the person

- `GET /api/v1/me/notifications` lists the last 50 with the unread count. `POST /api/v1/me/notifications/read` marks some or all read; only the person's own notifications change.
- `GET /api/v1/me/push/key`, then `POST` and `DELETE /api/v1/me/push/subscriptions`, turn alerts on and off for the phone in use. Only browsers' own push services are accepted, as for businesses.
- These need a person's own sign-in: an account session or a business session. Shop phones and shop staff are refused.

### Alerts

- **Same mechanism as businesses (ADR-083):**
  - notifications are written inside the action's own save;
  - alerts are sent at the end of each change that worked, and when the inbox is opened;
  - each notification is claimed once;
  - alerts more than an hour late are skipped;
  - phones that have gone away are removed.
- **Content:** the alert's title is the book or group's name, and the text comes from the app's own words (`notifications.kind`, English and Pidgin). **No amounts**, as for business alerts (ADR-016).
- **Where tapping goes:** to `/me/spaces/<id>`. The My Books screens (MB1) create that page; until then nobody can create a book, so nobody receives these alerts.

### What is notified so far

| Kind | To | When |
|---|---|---|
| `confirmation.answered` | The person who made the link | The recipient answers. The text differs by answer: received, not received, a different amount, something else |
| `space.joined` | The space's owners | Someone accepts an invite |
| `space.removed` | The person removed | They are removed, unless they removed themselves; it carries the space's name, since they can no longer open it |

Each later task adds its own kinds: collections to verify, payouts to approve, and the rest.

### Moved to other tasks

**Offline saving for books and groups moves to MB2,** with its first real use (`book.entry.create`). The outbox owner and a space-aware sync endpoint will be designed around that operation rather than built empty now. The audit's `space_id` was already added in F2.

## Consequences

- **Phase 1 is complete:** accounts without a business, spaces with row-level security, plans and the pilot switch, evidence and receipt reading, confirmation links, and now notifications. Nothing is visible to traders yet. MB1 is the first screen.
- **Tests:**
  - `account-notifications.test.ts`:
    - alerts on for a person with no business;
    - only push services accepted;
    - owners told when someone joins, with a phone alert carrying no amounts;
    - the sender told how a link was answered;
    - the removed person told;
    - marking read, own notifications only;
    - business owners included;
    - sign-in needed.
  - The isolation matrix covers the five `/me` routes.
