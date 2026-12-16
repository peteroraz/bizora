# ADR-098: Suspend and remove staff, however they sign in

## Status

Accepted on 11 Dec 2026. Extends ADR-077 (staff in one place).

## Context

Owners asked whether they can delete, remove or suspend a staff member added by email or by phone. They could only turn off staff who use a PIN on the shop phone. Staff who joined by an email or WhatsApp invitation could not be turned off once they had joined. Someone who left kept access. The help article said otherwise.

## Decision

- **Two actions for everyone on the Staff page**, whether they joined by email, by WhatsApp, or use a PIN:
  - **Suspend:** the membership becomes `INACTIVE`. They are signed out of this business at once and cannot sign in to it. **Switch back on** makes it `ACTIVE` again, within the plan's staff limit.
  - **Remove:** the membership becomes `REMOVED`. They are signed out, leave the Staff list and the plan's count, lose storefront enquiries, and cannot be switched back on. A new invitation (or adding a PIN staff member again) brings them back. An invited person comes back on their old membership with the new job and shop, so their past sales stay theirs.
- **Nothing is deleted.** The membership row stays, so sales, stock moves, approvals and the activity log still name the person.
- **The same rules as changing a job** (ADR-077): not yourself, not the owner, not someone above your own job; people who sign in with email need "manage users", PIN staff need "manage staff"; someone tied to one shop changes only staff of that shop.
- **Each action asks first** and takes an optional reason (up to 200 characters). It is recorded in the activity log as `membership.suspended`, `membership.reactivated` or `membership.removed`, with who, their job, and the reason.
- **A suspended person is told why** when they sign in, with a password or with Google: "Your access to this business is suspended. Ask the owner to switch you back on." Inviting a suspended person is refused with a pointer to **Switch back on**.
- **API:** `POST /api/v1/memberships/:id/suspend`, `/reactivate`, `/remove`. The older `POST /api/v1/staff/:id/deactivate` and `/reactivate` stay for PIN staff and ignore removed staff.

## Consequences

- No migration: `memberships.status` already holds free text; `REMOVED` is new.
- A removed person's own Bizora account stays, for any other business they work for.
- Suspended staff do not count towards the plan, as before for PIN staff.

**Later (ADR-106, 16 Dec 2026):** someone removed from their only business who signs in with a password now reaches their own account, with no business in it, instead of an error. They still cannot reach the business that removed them. Suspended people are still told they are suspended.
