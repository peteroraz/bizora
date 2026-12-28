# ADR-133: Fixes from the review of My Books and groups

## Status

Accepted on 28 Dec 2026, after CO2 (ADR-132). The owner asked for a review of My Books and groups, with testing and corrections, before CO3. The review read the API code and probed it with edge cases against Postgres. It also walked the screens on a 360 px phone, in English and Pidgin, online and offline. Amends ADR-107, ADR-114, ADR-126 and ADR-132. No migration.

## Decision

### My Books

- **The same record sent twice at once is the same record.** Two identical requests could both find no record and both try to save it. The second then hit the database's unique key, and its 409 "different record" made a phone mark a saved offline record as refused.
  - The clash is now checked again: if the saved record is the same, the answer is the record (a repeat), and the day's count is given back.
  - Corrections and moves sent twice at once are tried once more, and the second finds the first one done with the same ids.
- **Dates before 2000 are refused** (`occurredAt`), as typing mistakes. A record dated 1900 was saved, and then the book's screens failed: locally the database's time zone gave an offset in seconds that the driver can't read.
  - The API's database connection now reads times in UTC, as on Cloud SQL.
- **A due date can't be before the day of the lending or borrowing.**

### Books and groups (spaces)

- **Opening an invite link you're already in doesn't use it up.** An owner tapping the link they just sent, to check it, consumed it.
- **Leaving:** `POST /api/v1/spaces/:spaceId/leave`, for anyone in a book or group. The owners get a "{name} left." notification. A last owner can't leave (409 `LAST_OWNER`). On Officers, an officer has **Leave** next to their own name.
- **"Confirm it's you" for inviting** (`invite_to_space`), on the book and group invite routes. Changing a role and removing someone already asked (`change_staff`, ADR-126), and now the group's role route does too.
- **Notifications from a group open the group.** "Someone joined" and "someone left" carry the kind of space and open the group's Officers. Before, a group's notice opened a book page that said it didn't exist.

### Groups

- **Pasting a list is safe to repeat.** A member already in the group (same name, ignoring case and spaces, and the same phone) is shown as "already in the group" and not added. The same member twice in one list is shown as "in the list twice".
- **One member per place in the payout order**, among members who haven't left. The group's row is held while checking. A member who leaves gives up their place.
- **Join and leave days** can't be in the future in the group's time zone, or before 2000.
- **Money terms are the owner's** (`coop.rules.manage`): a member's own contribution and their place in the payout order. The secretary keeps names, phones and status. Before, a secretary could lower what a member pays.
- **The same member sent twice at once** waits on the group's row and then finds the first one. An id already used in another group is refused with 409, not a server error.
- **With no network** the group screens say "No network", with **Try again**. Before, they said "This group isn't one of yours" or "No groups yet". The service worker's no-network page for `/me` and `/join` is about books and groups, not sales and stock.
- Phones show as people write them (0803 123 4567). The member search waits for a pause in typing, and a slower, older answer never replaces a newer one.

## Not changed

- Shared books (MB7) still have no screens, as planned. The leave route works for them already.

## Tests

- API `books-groups-review.test.ts`:
  - dates before 2000 and due dates;
  - an invite kept open;
  - leaving, the owner's notification and where it opens;
  - pasting again and repeated lines;
  - payout places;
  - join and leave days;
  - the owner's money terms.
- Contracts: a repeated line in a pasted list.
- E2e `books-groups-review`: the same record (three at once), correction (two) and member (three) sent together against Postgres, each saved once with every answer a success. `coop-members`: pasting again adds nobody, and phones show as written.
- Isolation matrix: the leave route.
