# ADR-131: Cooperatives CO1, groups and their rules

## Status

Accepted on 28 Dec 2026. First step of Phase 3 in the roadmap (CO1), after the Phase 2 review. Builds on ADR-107 (spaces with row-level security), ADR-108 (plans and the pilot switch), ADR-113 (My Books, the pattern followed) and ADR-126 (Confirm it's you). Migration 0090.

## Decision

### A group is a space

- A group is a space of kind `group` (ADR-107), so it gets the space's members, roles, guard, row-level security and audit.
- Its own tables are space tables:
  - `coop_groups`: kind, label and profile;
  - `coop_rule_versions`: the rules.
- Starting a group needs Cooperatives switched on for the person in Admin (the pilot). The person who starts it is its owner. Starting a group costs nothing: group plans by number of members come with members (CO2, CO12).

### Kinds and labels

- Two kinds (document 1, section 1.4):
  - **rotating:** everyone pays each round and one or more members collect the pot;
  - **savings:** each member saves into their own balance.
- People choose the name they know, and it sets the kind and a usual frequency:

  | Label | Kind | Usual frequency |
  |---|---|---|
  | Ajo | rotating | weekly |
  | Esusu | rotating | monthly |
  | Adashe | rotating | weekly |
  | Daily collection (alajo) | savings | daily |
  | Thrift | savings | weekly |
  | Cooperative society | savings | monthly |
  | Welfare fund | savings | monthly |
  | Something else | chosen by the organiser | monthly |

### Rules, as versions

- `groupRulesSchema` in contracts, plain fields:
  - contribution (minor units, as a string) and frequency (daily, weekly, every 2 weeks, monthly);
  - first round;
  - rotating: payout order (fixed list, by lot, chosen by the organiser) and payouts per round;
  - admin fee;
  - penalty and days of grace;
  - savings: withdrawal notice, minimum balance and fee;
  - one or two officers to approve payouts, withdrawals and corrections;
  - other rules in the group's own words.
- Checked against the kind: rotating needs a payout order and no withdrawal rules; savings the reverse.
- **Versions are immutable.** A database trigger refuses any update or delete. A change is a new version from a date:
  - today or later in the group's time zone;
  - not before the last version's date.

  Versions are numbered under a lock on the group's row.
- **Rules now:** the latest version in force today; before the first round, version 1. A later version shows as **Rules coming** until its date.
- Changing the rules is the owner's, and asks "Confirm it's you" (`change_group_rules`, ADR-126), since the rules decide what every member owes.

### Roles

New permissions:

| Permission | Who has it |
|---|---|
| `coop.read` | Every officer: owner, chairman, treasurer, secretary, collector, auditor |
| `coop.profile.manage` | Owner, secretary |
| `coop.rules.manage` | Owner |

Plain members get their own view with CO10.

### Screens

- **My groups** in the switcher at the top of My Books (`/me/groups`). It shows when Cooperatives is on for the person or they are in a group. The place the person is in shows its name; on a small phone the others shrink to icons, so the header fits 360 px.
- **Start a group** (`/me/groups/new`): choose the label, then one form with the name, money, rules and profile.
- **The group's page** (`/me/groups/[id]`):
  - the profile;
  - **Rules now** in plain sentences;
  - **Rules coming**;
  - **All rule versions**, each with its date and who made it.
- **Change the rules** (`/me/groups/[id]/rules`) and **Change the details** (`/me/groups/[id]/settings`).
- **Sign-up:** `/register?start=groups` (intent `groups`) makes an account without a business and opens My groups; signing in later with that intent opens it too.
- Help: a `cooperatives` help module with two guides. My Books help includes them; the business Zora doesn't. The public guides get a Groups group.

### API

| Route | What it does |
|---|---|
| `GET`/`POST /api/v1/groups` | The person's groups; start one |
| `GET`/`PATCH /api/v1/groups/:spaceId` | The group; change the profile |
| `POST /api/v1/groups/:spaceId/rules` | Change the rules |

All are in the isolation matrix. Shop phones and people outside the group are told it doesn't exist.

## Not in CO1

- **Inviting the second officer:** with members and roles (CO2). The invite API exists; the plan's "two officers before collecting" is enforced there.
- **Custom round dates:** with rounds (CO3). CO1 has the four regular frequencies.

## Tests

- API:
  - the pilot switch;
  - version 1 from the start date;
  - rules checked against the kind;
  - a rule change from a later date;
  - no past date, and not before the last change;
  - versions refused by the trigger on update and delete;
  - the owner and secretary keep the profile; only the owner changes the rules; a collector reads;
  - a stranger and a shop phone get 404;
  - the isolation matrix.
- E2e `coop-groups`:
  - sign up through the groups link;
  - not in the pilot, then switched on;
  - the switcher fits a 360 px phone;
  - start an ajo;
  - the rules in sentences;
  - a change from next week shown as coming;
  - the details changed.
- Help: two group questions answered first by the right guide.
