# ADR-136: Cooperatives CO5, recording contributions and checking them

## Status

Accepted on 29 Dec 2026. Fifth step of Phase 3 (CO5), on the rounds (ADR-134) and the group ledger (ADR-135). Migration 0094. Penalties as charges, planned alongside, move to their own step after this one (see below).

## Decision

### Recording

- The collector, the treasurer or the owner (`coop.collect`) records money a member paid:
  - amount (bigint minor units), and cash, bank transfer or POS;
  - the day received (not in the future, not before 2000);
  - a reference, and an optional receipt photo;
  - **where the money is now**: with the collector who took it, with the treasurer, or in the group's bank account. By default a transfer or POS is in the bank; cash is with whoever took it. Only a collector can hold money as the collector.
- **The id is made on the phone.** The same record sent again, even at the same moment, is answered with the first one. The same id with different details is refused (409).
- **With no network**, the record joins the phone's waiting list from My Books (ADR-115), marked for the group. It sends by itself when the network is back.
- A group records money only once it has a treasurer or chairman besides the owner (409 `NEEDS_SECOND_OFFICER`, the owner's decision of 16 Dec).

### Checking

- The treasurer, the chairman or the owner (`coop.verify`) verifies or rejects each reported contribution.
- **Nobody checks their own.** The API refuses it (403), and so does the database: `verified_by <> reported_by` and `rejected_by <> reported_by`.
- **Only verified money counts.** A reported contribution shows as "waiting to be checked" and posts nothing; a rejected one never posts.
- **Verifying, once:** a second verify by the same person is a repeat, and anyone else gets 409. Verifying:
  1. makes any rounds due by now;
  2. splits the money across the member's charges (`coop_allocations`): rounds chosen by the treasurer first, then the oldest unpaid;
  3. keeps what is left as **paid ahead**, used as later rounds are made;
  4. posts to the ledger: the place where the money is held, against the member's savings or the pot.

  Allocations always add up to the contribution. "Confirm it's you" (`check_group_money`) applies.
- **Rejecting** needs a reason. The person who recorded it gets a notification that opens the rejected list.
- **Undoing a verified contribution** needs a reason. The ledger entry and every allocation are mirrored, and the original stays. With two approvers for corrections in the rules, the first person asks and someone else completes it. The person who asked can't complete it.
- **The database keeps the record honest:** what a contribution recorded can never change; the status only moves forward (reported → verified or rejected; verified → undone); and a checked contribution keeps who checked it. Allocations can't be changed. Row-level security on both tables.

### What is owed now

- Each charge's due amount is its charge, less any cancelling row and the allocations on it (`chargesFor`).
- Everything that showed what was owed (rounds, a round's members, arrears) now counts verified money.
- Leaving cancels only what is still due on rounds from the day the member left. What they already paid stays paid.

### The five numbers (section 1.4)

**Expected so far**, **Waiting to be checked**, **Verified**, **Still to pay** (expected so far less what was verified, today's round included) and **Available**. Available is from the ledger, split by bank, treasurer and collectors.

- **The group's page** shows all five, with **Record contribution** and **To check: ₦…**.
- **A member's page** shows theirs, with **Paid ahead** in place of Available.

### Screens

- **Record contribution** (`/me/groups/[id]/collections/new`): the member (also chosen from their page), their round amount, the fields above, and the receipt photo, which needs the network. It confirms "recorded" or "kept on this phone", and is ready for the next member.
- **Contributions** (`/me/groups/[id]/collections`):
  - tabs for To check, Verified, Rejected, Undone and Mine;
  - each contribution shows who recorded and who checked it, the reason, and the receipt;
  - Verify, Reject (with a reason), Undo and Agree to undo;
  - the records still waiting on this phone.
- **Rounds** show what was paid of what was expected.
- Help: a new guide, "Record contributions and check them".

### API

| Route | Permission |
|---|---|
| `POST /api/v1/groups/:spaceId/collections` | `coop.collect` (works offline) |
| `GET /api/v1/groups/:spaceId/collections?status=&memberId=&mine=1` | `coop.members.read` |
| `POST /api/v1/groups/:spaceId/collections/:collectionId/verify` `{ rounds? }` | `coop.verify`, Confirm it's you |
| `POST …/reject` `{ reason }` | `coop.verify` |
| `POST …/reverse` `{ reason }` | `coop.verify`, Confirm it's you |

All are in the isolation matrix.

## Not in CO5

- **Penalties as charges** (the treasurer adds one, never by itself) get their own step. The ledger has the rule (ADR-135), but a rotating group has no savings to charge, so how a penalty is paid needs its own design. This keeps CO5 reviewable.
- **Choosing rounds on screen:** the API takes them; the screen pays the oldest first for now.
- **Disputes:** CO9.
- **A receipt photo with no network:** the record can be kept on the phone without it.

## Tests

- API `coop-collections.test.ts` (10):
  - recording waits for a second officer;
  - who can record;
  - reported money stays out of the books and out of the five numbers' verified money;
  - nobody checks their own (API and database);
  - verify once, with the money where it is held;
  - reject with a reason, and the notification;
  - an offline record saved once, and its id refused for a different record;
  - a part payment;
  - chosen rounds first;
  - paid ahead, then used by the next round (clock moved a week);
  - undo with a reason;
  - two approvers for undoing;
  - records can't be changed or deleted.
- Rounds test updated for the five numbers' outstanding.
- E2e `coop-collections`: the collector records one contribution online and one with no network (which sends itself); the treasurer verifies one and rejects the other; the five numbers; the collector's notification; 360 px.
