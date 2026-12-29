# ADR-137: Cooperatives, penalties as charges

## Status

Accepted on 29 Dec 2026. Planned with CO5 (ADR-136) and given its own step, on the rounds (ADR-134), the group ledger (ADR-135) and contributions (ADR-136). Migration 0095.

## Context

The rules can set a penalty for a missed payment after some days of grace (ADR-131). The product spec says the treasurer adds it as a separate charge, never hidden in the contribution, and a waiver is a new row with an approval. A rotating group has no savings to take a penalty from, so a penalty has to be paid with money like a round.

## Decision

### What is late

- A round is late for a member when, at the end of the rules' days of grace, what they paid on it was less than its charge.
- **It goes by the day the money was received**, not the day it was checked. Money received in time but verified later is in time. Paying late doesn't take the round off the list.
- Each round uses the penalty and the grace days of the rules it ran under.
- If a member has a contribution still **waiting to be checked**, the round is shown, but no penalty can be added until it is checked: it may have come in time.

### Adding a penalty

- **Never by itself.** The treasurer, the chairman or the owner (`coop.verify`) adds it, one member and one round at a time, or **Add all**.
- A penalty is a charge of its own kind (`coop_obligations.kind = 'penalty'`), on the late round, at the rules' amount. One per member per round: the database's unique index makes adding twice, or two officers at once, add it once.
- Rounds that aren't late, or have a contribution waiting, are skipped and the reason given.
- "Confirm it's you" (`group_penalty`) applies, and the owner gets the usual alert.

### Paying a penalty

- Money pays, in this order: rounds the treasurer chose, the oldest unpaid rounds, **then penalties**, oldest first, then ahead. Money for the rounds isn't taken for a penalty without anyone saying so.
- When recording, the collector can say the money is **for the penalty** (`coop_collections.pays = 'penalties'`). It then pays penalties first, then rounds. This is part of what was recorded and can't change. Records kept on phones from before this step still match (the field joins the record's hash only when it isn't the usual).
- Money paid ahead pays only rounds, never a penalty.
- **In the ledger**, the part of a verified contribution that paid a penalty is credited to the group's **penalties** income, not the pot or the member's savings. Undoing the contribution mirrors that too, and the penalty is owed again.
- A member who leaves still owes the penalties they had; leaving cancels only rounds from the day they left.
- The five numbers stay contributions only. Penalties show beside them: owed, and how many there are to add.

### Waiving a penalty

- With a reason, by someone with `coop.verify`. What is still due comes off by a cancelling row (`cancels_obligation_id`, reason "Waived: …"); the penalty and anything paid on it stay.
- **With two approvers for corrections** in the rules, the first person asks (`coop_waivers`, status `requested`) and someone else agrees. Anyone with `coop.verify` can decline the request, and the person who asked can take it back. Declining keeps the penalty owed.
- A fully paid penalty can't be waived (409): undo the contribution that paid it instead.
- A waiver can't be deleted, and only moves from asked to waived or declined (a trigger). Row-level security on `coop_waivers`.

### Screens

- **Penalties** (`/me/groups/[id]/penalties`): the rules' penalty; tabs To add, Owed, Paid and Waived; Add penalty and Add all; Waive with a reason, Agree to waive and Don't waive.
- The group's page links to it with what is owed and how many are to add. **Who is behind** links to it when someone is past the grace days. A member's page shows **Penalties owed**.
- **Record contribution** asks "What is this money for?" when the member owes a penalty. Contributions show "For the penalty".
- Help: a new guide, "Add a penalty for a late round, or waive one".

### API

| Route | Permission |
|---|---|
| `GET /api/v1/groups/:spaceId/penalties?memberId=` | `coop.members.read` |
| `POST /api/v1/groups/:spaceId/penalties` `{ items: [{ memberId, roundId }] }` | `coop.verify`, Confirm it's you |
| `POST …/penalties/:penaltyId/waive` `{ reason? }` | `coop.verify`, Confirm it's you |
| `POST …/penalties/:penaltyId/decline` | `coop.verify` |

All are in the isolation matrix.

## Not in this step

- **Fees** as charges: the kind is ready to add; no group has asked yet.
- **Taking a penalty from a savings member's balance** (the ledger's `charged` rule): it comes with withdrawals (CO8), where what is owed is taken off what a member gets.
- Telling a member their penalty: members don't sign in yet (CO10).
- One approvals list for waivers, payouts and withdrawals: CO9.

## Tests

- API `coop-penalties.test.ts` (6): who is late by the day received, with a waiting contribution marked; only `coop.verify` adds, at the rules' amount, once, and the five numbers are unchanged; rounds first, then penalties, the penalty first when recorded for it, penalty money in the group's penalty income, and undoing puts it back; waiving with a reason, the cancelling row, and no waiving a paid penalty; two approvers, declining, and agreeing; isolation and no changes.
- E2e `coop-penalties`: the treasurer adds two penalties; the collector records ₦500 for Musa's penalty and the treasurer verifies it; the treasurer waives Ada's with a reason; 360 px.
