# ADR-132: Cooperatives CO2, members and officers

## Status

Accepted on 28 Dec 2026. Second step of Phase 3 in the roadmap (CO2). Builds on ADR-107 (spaces), ADR-108 (plans), ADR-131 (groups and rules) and the owner's decisions of 15–16 Dec: every group needs at least two officers (the owner and a treasurer or chairman) before it records contributions, and group plans go by member band. Migration 0091.

## Decision

### Members are a register, not accounts

- A group's members live in `coop_members`, a space table with row-level security. A member needs no account. `user_id` is there for CO10, when a member claims their place.
- Each member gets a **number**, unique in the group, in the order added. Numbers are taken under a lock on the group's row, so two officers adding at once never get the same one.
- Fields:
  - name;
  - phone in E.164, checked against the group's country (from its money);
  - joined on, and left on;
  - status: `active`, `on_hold` or `left`;
  - an own contribution, where the member pays a different amount from the group's (bigint minor units);
  - a place in the payout order.
- **Never deleted.** A member who leaves is marked `left` with a date. A check in the database keeps `left` and its date together. Their records stay, and they can come back.
- Adding takes an id made on the phone, so pressing Add twice adds one member.

### Private details

- Next of kin is kept in `coop_member_private`, apart from the register, and only if the owner turns on `keep_private_details` for the group.
- Only the owner and the treasurer (`coop.members.private`) see or change it.
- The log records which fields changed, never the details themselves.

### Paste a list

- `parseMemberList` in contracts reads one member a line from a WhatsApp list or a note:
  - a name and a phone in any order;
  - numbering, bullets and WhatsApp's date prefixes left out;
  - a line with no phone is a member with no phone.
- A phone that isn't a real number is reported with its line, never guessed or saved.
- The screen checks first (`dryRun`) and shows what was read, then adds only the lines that were right. Up to 500 lines.

### Plan bands

- The group's plan is the smallest `cooperatives` band that fits its members who haven't left. Adding or bringing back a member past the largest band is refused (402 `PLAN_LIMIT`).
- Collectors are limited by the band: active collectors plus open collector invites. The general space routes refuse to invite or make a group collector, so the limit can't be avoided. The group's officer routes check it and then use them.
- Paying for a bigger band is CO12.

### Officers

- Officers are space members with accounts (ADR-107).
- New permissions:

  | Permission | Who has it |
  |---|---|
  | `coop.members.read` | Every officer |
  | `coop.members.manage` | Owner, secretary |
  | `coop.members.private` | Owner, treasurer |

- **Two officers before money:** `officersReady` is true when the group has an active chairman or treasurer. The group's page and its Officers page say so until then. `assertOfficersReady` refuses with 409 `NEEDS_SECOND_OFFICER`, for CO5 to call when contributions are recorded.
- After **Start the group**, the owner lands on Officers to invite the second officer.

### Invite links

- The owner makes a link for one role and sends it on WhatsApp or copies it. A link works once, for 7 days; only its hash is kept.
- `/join?token=` is the page for any space invite (a group or a shared book). It shows what the invite is for and the role:
  - someone signed in taps **Join**;
  - someone else signs in or creates an account, and comes back to the page.
- Sign-in and sign-up take a `returnTo` in `/me` or `/join` (`safePersonalReturn`), and nothing else.

### Screens

- **Members** (`/me/groups/[id]/members`): the count against the plan; filters for active, on hold, left and everyone; search by name, phone or number; add a member; paste a list.
- **A member** (`/me/groups/[id]/members/[memberId]`): details; put on hold, mark as left, bring back; change details; next of kin where kept.
- **Officers** (`/me/groups/[id]/officers`): the officers and their roles; the owner changes a role or removes someone; make an invite link; invites not yet answered, with Cancel.
- **The group's page:** the two-officer notice, and links to Members and Officers.
- **Change the details:** the owner's **Keep members' next of kin**.
- Help: two guides, "Add and manage a group's members" and "A group's officers and invite links".

### API

| Route | Permission |
|---|---|
| `GET /api/v1/groups/:spaceId/members` | `coop.members.read` |
| `POST /api/v1/groups/:spaceId/members` | `coop.members.manage` |
| `POST /api/v1/groups/:spaceId/members/import` | `coop.members.manage` |
| `GET /api/v1/groups/:spaceId/members/:memberId` | `coop.members.read` |
| `PATCH /api/v1/groups/:spaceId/members/:memberId` | `coop.members.manage` (next of kin also `coop.members.private`) |
| `GET /api/v1/groups/:spaceId/officers` | `coop.read` |
| `POST /api/v1/groups/:spaceId/officers/invites` | `space.members.manage` |
| `PATCH /api/v1/groups/:spaceId/officers/:officerId` | `space.members.manage` |

All are in the isolation matrix.

## Not in CO2

- Members claiming their place with an account, and their own view: CO10.
- Rounds and what each member owes: CO3.

## Tests

- API (`coop-members.test.ts`):
  - numbers in order; adding twice adds once; a bad phone refused;
  - a pasted list checked, its problems reported and the good lines saved; search;
  - on hold, left and back;
  - next of kin by the group's setting and the role;
  - the second officer invited and joining; the ready flag; collectors limited by invite and by role change, including through the general space routes;
  - plan bands as the group grows, and refusal past the largest.
- E2e `coop-members`: start a group; land on Officers; invite a treasurer, who joins through the link from a new account; paste a list; add a member; change one and mark them as left; next of kin.
