# ADR-077: Staff in one place: a shop for everyone, WhatsApp invitations, moving staff

## Status

Accepted on 29 Nov 2026. Changes how invitations choose a shop (ADR-032), and builds on PIN staff (Addendum v1.2 §6) and shop phones (ADR-026).

## Context

The owner asked for four things:

- Every staff member is given a shop, or all shops. A business with one shop uses it. When the owner chooses nothing, the first shop is used.
- Owners can move staff to another shop, another job, or both.
- All staff management sits on the Staff page in the side menu, not in Settings.
- Staff can be invited by WhatsApp number.

Before this change, inviting was in Settings → Staff, by email only, with no shop choice. An invitation with no shop meant the whole business, or the whole organization when no business was named. PIN staff were added on the Staff page, always for one shop. Nobody could be moved after joining.

## Decision

### A shop for everyone

- Invitations and PIN staff take `branchId`: one shop, `null` for all shops, or left out. Left out means the business's first open shop, the oldest by creation, which is the only shop for most traders. The Staff page's shop box starts on that shop and offers "All shops".
- Someone tied to one shop can place staff only in that shop.
- Exceptions:
  - An **administrator** invited or moved to all shops still covers the whole organization, as before. This keeps organization-wide settings such as the brand theirs.
  - An invitation sent before the workspace has a business stays organization-wide.

### PIN staff for all shops

- A PIN staff member set to all shops is listed on, and can sign in at, every shop phone of the business.
- Their session is pinned to the shop of the phone they signed in on. The request guard treats that shop as their own, so "all shops" never gives a PIN session business-wide access.

### Invitations by WhatsApp

- `POST /invitations` takes an email or a WhatsApp number (`phoneE164`), not both.
- Bizora has no WhatsApp sending, so a WhatsApp invitation returns `whatsApp.href`: a `wa.me` link with a message holding the invite link. The Staff page opens it, and the owner sends it from their own WhatsApp.
- The inviter can already invite this job, so holding the link gives them nothing new.
- The person opens the link and enters their name, the email they will sign in with, and a password (the owner chose "email on the link").
  - A **new email** gets an account, unverified, and the usual "verify your email" message.
  - An email that **already has an account** must give that account's password. An account that signs in with Google must use Continue with Google.
  - The invitation records the email once accepted.
- `POST /invitations/peek` tells the invite page only whether the link needs an email. It reveals nothing else and is rate-limited.
- **Pending invitations.** A second pending invitation to the same number is refused. "Send again on WhatsApp" makes a fresh link. Bizora support cannot resend a WhatsApp invitation; the owner does it from Staff.
- Migration 0056: `invitations.email` becomes nullable, and `phone_e164` is added, with a check that one of the two is set.

### Moving staff

- `PATCH /memberships/:id` takes `{ role?, branchId? }`, for people and PIN staff alike.
- Rules:
  - The owner cannot be changed, and nobody changes themselves.
  - Nobody gives a job above their own, or changes someone whose job is above theirs.
  - People with their own sign-in need `users.manage` (owner, administrator).
  - PIN staff need `staff.manage` (also managers), and keep a shop job: sales person, cashier, store keeper or general staff.
  - Someone tied to one shop only moves staff of that shop, within it.
- Moving someone to one shop clears their default shop.
- The change is audited (`membership.changed`, from and to), and the person is signed out of this workspace only, so the new job and shop apply at once.

### One place

- The Staff page holds everyone:
  - people and PIN staff in one list, each with Change;
  - "Bizora opens in" for people in all shops;
  - Invite staff (by email or by WhatsApp), with those waiting to join;
  - Add staff with a PIN;
  - shop phones.
- The Staff menu shows for anyone who can see the team (`users.read`, `users.invite`, `staff.manage`, `devices.manage`).
- Settings has no Staff tab. `/app/settings?tab=team` opens the Staff page.

## Consequences

- Owners place, move and invite staff from one screen, and can invite staff who have WhatsApp but no email address to hand.
- Staff invited by WhatsApp still need an email to sign in on their own phone. Staff with no email are added with a PIN for the shop phone.
- Invitations from the API that named no shop used to mean the whole business. They now mean the first shop. Callers that want all shops send `branchId: null`.
