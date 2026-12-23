# ADR-122: Staff who sign in with a username

## Status

Accepted on 23 Dec 2026, from the owner's voice note and answers of the same day. Builds on ADR-077 (staff in one place), ADR-098 (suspend and remove) and ADR-106 (accounts). Migration 0086.

## Context

Many staff have no email. Until now they could work only on a shop phone with a PIN (ADR-010), never on their own phone: an invitation, even by WhatsApp, asks for an email (ADR-077).

The owner asked for this:
- The owner fills a short form for the staff member: first name, surname, phone and an optional photo, and chooses their job.
- Bukzora makes a username and a temporary password, and a link to send them.
- At the first sign-in, the person must change the password. After that they keep the username and use their own password.
- The owner can remove them and reset their password.
- The business's **Administrator role** can do the same as the owner.
- A **manager** can do it too, but the owner sees and approves it. A manager's new login works only once approved, and so does a manager's password reset (owner, 23 Dec).
- Usernames look like `ada@vigofoods`, from the first name and the business's link name.
- The owner also asked that a former worker's username could be given to a new person. We agreed instead that removing someone frees their place on the plan at once, so a new login can be made, and each person's sales stay under their own name.

## Decision

### Accounts

- `users.kind` gains `'username'`.
- Such a user has:
  - a unique `username`, with no email;
  - `first_name`, `surname` and `phone_e164`;
  - a password hash.
- They belong to one business, through one membership, and have no account of their own. They can't start a business or My Books, and with no active membership they can't sign in at all.
- A small photo is kept in `user_photos` (at most 200 KB, made 256 pixels a side on the phone). The Staff page shows it to people who may see staff.

### Usernames

- The first name, in plain lowercase letters, then `@`, then the organization's handle: `ada@ngozi-fabrics`.
- If that is taken, the first name and surname (`ada.okafor@…`), then a number (`ada2@…`).
- A handle has no dots, so a username is never mistaken for an email. The same sign-in box takes either, in any letter case.

### Temporary passwords

- Eight readable letters and numbers (`k7dq-m4xa`), with no 0, o, 1, l or i.
- Kept only as a hash. Shown once to whoever made them, with a **Send on WhatsApp** button: a `wa.me` link to the phone given, holding the sign-in link (`/login?u=<username>`), the username and the password.
- **They work for 7 days** (`temporary_password_expires_at`), from when they are made, or from approval for a manager's request.
- While `must_change_password` is set, signing in answers `PASSWORD_CHANGE_REQUIRED` and gives no session. The sign-in page then asks for the person's own password, and `POST /api/v1/auth/first-password` checks the temporary one, sets the new one (it must differ, and follows the usual password rules) and signs them in.
- A temporary password that has expired answers `PASSWORD_EXPIRED`.
- Setting a new password only replaces the one that was checked, so a reset made at the same moment isn't undone.

### Who may do what

- `POST /api/v1/staff-logins` makes a login, and `POST /api/v1/staff-logins/:membershipId/reset` a new temporary password. Both are open to `users.manage` (owner, administrator) and `staff.manage` (also managers).
- Rules:
  - nobody gives a job above their own;
  - a manager can't reset the password of another manager;
  - nobody resets their own password here;
  - someone tied to one shop manages only that shop's staff.
- **Owner and administrators act at once.** A reset signs the person out everywhere.
- **A manager asks:**
  - a new login's membership is `PENDING`, so it can't sign in (`LOGIN_WAITING`);
  - a reset is kept in `staff_login_requests` with its new password hash, and the old password works until it is approved;
  - one waiting request per person.
- The owner and administrators get a notification (`staff.login_waiting`) and see **Waiting for your approval** on Staff (`GET /api/v1/staff-logins/requests`, `POST …/requests/:id/approve|refuse`).
  - **Approving** activates the login, or replaces the password and signs the person out. The 7 days start then.
  - **Refusing** a new login removes it and frees its place on the plan.
  - Each request is locked while it is answered, so two people can't both act on it.
  - The manager hears the answer (`staff.login_approved` or `staff.login_refused`).
- **Logins waiting for approval count towards the plan's staff**, so approving one never goes over.
- Removing, suspending and changing jobs work as for anyone with their own sign-in (ADR-077, ADR-098): by `users.manage`. A removed or suspended person's username no longer signs in (`ACCESS_ENDED`, `ACCESS_SUSPENDED`).
- Every step is audited:
  - `staff_login.created`;
  - `staff_login.password_reset`;
  - `staff_login.approved` and `staff_login.refused`;
  - `staff_login.password_chosen`.

  Passwords and photos are never written to the audit.

### Forgotten passwords

These staff have no email for a reset link. The forgot-password page tells them to ask their owner or manager, who makes a new temporary password.

## Consequences

- Staff with no email can work on their own phones, and every sale they make is theirs.
- The sign-in box now says "Email or username".
- PIN staff on shop phones are unchanged.
- The username and temporary password travel together on WhatsApp. The forced change at the first sign-in and the 7-day expiry limit the harm if the message is seen by someone else.
- Admin shows such people as signing in with a username.
- Tests:
  - `staff-logins.test.ts`: usernames, photos, the first sign-in, expiry, removal, a manager's requests approved and refused, the plan count, resets, and other businesses kept out;
  - `staff-usernames.e2e.ts`: the form, the WhatsApp link, the link sign-in, choosing a password, and signing in again.
