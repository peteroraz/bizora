# ADR-135: Cooperatives CO4, each group's own ledger

## Status

Accepted on 28 Dec 2026. Fourth step of Phase 3 (CO4), as planned in the database document ("Group ledger") and the architecture document. Migration 0093. Nothing posts yet: collections (CO5), hand-overs (CO6), payouts (CO7) and withdrawals (CO8) post through this service. So there are no screens or routes in this step.

## Decision

### Why double entry

- A group holds other people's money in several places: its bank account, the treasurer's cash, and each collector.
- "Money held, by place" and "what each member has saved" must always add up. Double entry makes that a property of the records, not a report that might drift.
- It gives auditors a trail.

### Tables, apart from the business ledger

- **`coop_accounts`**, made the first time they are used:
  - **assets:** `bank`, `treasurer_cash`, `collector:<officer>` (the cash an officer holds);
  - **liabilities:** `member:<member>` (a savings member's money), `pot_payable` (a rotating group's pot);
  - **income:** `fees`, `penalties`.
- **`coop_journal_entries`:** a date, what the entry records (`collection`, `handover`, `payout`, `withdrawal`, `charge`, plus its id), a memo, and the entry it reverses.
- **`coop_journal_lines`:** debit positive, credit negative, never 0.
- No group entry can touch `journal_entries`, and the business ledger can't touch these.

### What the database enforces

- **Balanced:** at the end of each save, every entry has at least two lines that add up to 0. A deferred constraint trigger checks it, as in the business ledger.
- **In one group:** every line is in its entry's group, on that group's own account. The trigger checks this too, even for the tables' owner, so a foreign key to another group's account can't slip past row security.
- **Unchanged:** entries, lines and accounts can't be updated or deleted. A mistake is undone by a reversing entry, at most once per entry.
- **Once per record:** one entry per record (unique index), and posting the same record again returns the first entry.
- Row-level security and the space role on all three tables.

### The posting rules (`CoopLedgerService`)

One function per event, run inside the caller's save, so an entry stands or falls with the record it posts:

| Event | Debit | Credit |
|---|---|---|
| Verified collection | Where it is held (bank, treasurer, collector) | Member's savings (savings group) or the pot (rotating) |
| Confirmed hand-over | Treasurer or bank | The collector |
| Paid payout | The pot | Treasurer or bank |
| Settled withdrawal | Member's savings | Treasurer or bank |
| Fee or penalty charged | Member's savings | Fees or penalties |

- Amounts are bigint minor units, more than 0. A hand-over goes to the treasurer or the bank, never to a collector.
- `balances()` shows each place's money, each member's savings, the pot, and income, as positive amounts.
- It always holds that **money held = owed to members and the pot + income**.

### Also in this step

- `space-tables-rls.test.ts`: every table with a `space_id` has row-level security and a policy for the space role. The only exceptions are audit events and a person's notifications. A new space table without them fails the build.

## Tests

- `coop-ledger.test.ts`:
  - every rule for a savings group, with the held = owed + income check;
  - a rotating group's pot and payout;
  - posting once and reversing once, with the original kept;
  - amounts of 0 and a hand-over to a collector refused;
  - the database refusing an unbalanced entry and a line on another group's account (also as the tables' owner);
  - updates and deletes refused;
  - other groups' lines invisible to the space role.
