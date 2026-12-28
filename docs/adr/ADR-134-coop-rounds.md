# ADR-134: Cooperatives CO3, rounds and what each member owes

## Status

Accepted on 28 Dec 2026. Third step of Phase 3 (CO3), after CO2 (ADR-132) and the review fixes (ADR-133). Builds on ADR-131 (rule versions). Migration 0092. Collections (CO5) will pay against what is owed here.

## Decision

### The schedule

- `roundsUntil` and `nextRounds` in contracts work out the due dates from the rule versions:
  - daily, weekly or every 2 weeks from the version's first round;
  - monthly on the first round's day of the month, or the month's last day when it is shorter (31 Jan → 28 Feb), counted from the first round each time so it doesn't drift;
  - **custom:** the group's own list of dates (`customDates`, up to 400). New frequency `custom`. The dates are sorted with no repeats, and the first round is the first date.
- Each version sets the rounds from its date until the next version's. Of two versions from the same date, the later one applies.
- Round numbers count from the group's first round, so they match what members call them ("round 7").

### Rounds are made on their day

- `coop_rounds` (number, due date, the rule version it runs under) and `coop_obligations` (what a member owes for a round). Both are space tables with row-level security.
- **Immutable:** a trigger refuses updates and deletes. A charge that no longer applies is cancelled by a new row with the opposite amount, pointing at it (`cancels_obligation_id`).
- A round is made on its due date, by whichever comes first:
  - the daily job (Cloud Scheduler, 00:15 Lagos, `POST /api/internal/v1/group-rounds/run` with the cron secret);
  - opening the group, its rounds, arrears or a member;
  - before any change to members.

  Making is idempotent: the group's row is held while numbering, and unique keys stop a second copy. Once rounds are made, they are the record, and numbering carries on from the last one made.
- **Who owes a round,** when it is made: members who had joined by its day and are active, or who left after it. Each owes their own amount or the rules'. Members on hold owe nothing for rounds made while they are on hold.
- **Joining late:** a member added with a join day in the past owes the rounds already made since then, in the same save. Pasting a list takes one join day for everyone. On screen, the join day starts at the group's first counted round.
- **Leaving:** charges for rounds on or after the day they left are cancelled. Earlier ones stay owed. From CO5, only charges with nothing paid on them will be cancelled.
- **Rounds before Bukzora:** rounds are counted from `rounds_from`: the first round, or 31 days before the group was started on Bukzora if that is later. Older rounds were settled before Bukzora and would only show as false arrears. Numbers still count from the first round.

### What is shown

- **Rounds** (`/me/groups/[id]/rounds`):
  - the next three rounds, with what each should bring in from today's members;
  - the rounds so far, newest first: what each should bring in, how many members owe it, and in a rotating group who collects from the payout order (places per round from `payoutsPerRound`);
  - older rounds in pages of 30.
- **A round:** each member's charge, and "not owed: they left".
- **Who is behind** (`/me/groups/[id]/arrears`): members owing for rounds that have passed (due before today), most owed first, with the number of rounds, the first one missed, and a Call link. Worked out, never typed. The days of grace are shown; a penalty is never added by itself (penalties as charges come later).
- **The group's page:** the next round and arrears in short. **A member's page:** expected so far, owed for past rounds, and their next round.
- Money received is 0 until CO5, and the screens say recording contributions comes next.
- Every officer sees rounds and arrears (`coop.members.read`).

### API

| Route | Permission |
|---|---|
| `GET /api/v1/groups/:spaceId/rounds` (`?before=` for older) | `coop.members.read` |
| `GET /api/v1/groups/:spaceId/rounds/:roundId` | `coop.members.read` |
| `GET /api/v1/groups/:spaceId/arrears` | `coop.members.read` |
| `POST /api/internal/v1/group-rounds/run` | the cron secret |

The three group routes are in the isolation matrix.

## Owner action

`terraform apply` for the new Cloud Scheduler job `bizora-group-rounds`. Until then, rounds are made whenever a group is opened, so nothing is missed. Only a group nobody opens waits.

## Not in CO3

- Penalties and fees as charges, and waivers with approval: CO5 and CO9.
- What was paid: CO5.
- A history of holds: a member's status is read when a round is made, and the daily job keeps that close to the day.

## Tests

- Contracts `rounds.test.ts`:
  - weekly numbering;
  - month ends;
  - a rule change from its date only;
  - two versions on one date;
  - custom dates;
  - a long daily history and the next rounds.
- API `coop-rounds.test.ts`:
  - rounds made once however often they are opened;
  - charges by join day and own amount;
  - arrears and their order;
  - a round's lines;
  - a member's page and the group's summary;
  - who collects;
  - leaving cancels from that day only;
  - rows that can't be changed;
  - the next round under the new rules, with a member on hold;
  - custom dates;
  - rounds long before Bukzora;
  - the daily job behind its secret;
  - officers only.
- E2e `coop-rounds`:
  - an ajo started three weeks ago;
  - the list pasted with its join day;
  - rounds and the next one;
  - a round's members;
  - who is behind, with a call link;
  - custom dates in the rules form;
  - fits 360 px.
