# ADR-107: Spaces, the space guard, and row-level security for books and groups

## Status

Accepted on 16 Dec 2026. Task F2 of the My Books and Cooperatives plan (`docs/plans/my-books-and-cooperatives/`). Builds on:
- ADR-106 (accounts without a business);
- ADR-043 (tenant isolation, and why row-level security waits for business tables).

Migration 0076.

## Context

A personal book and a group must be as separate from each other, and from every business, as two businesses are. They differ from businesses in two ways:
- **One person belongs to many.** A trader can have a shop, two books and three groups at once. Binding the session to one of them, as business sessions are, would mean signing in again to switch.
- **They are new tables.** None of the reasons ADR-043 gives for waiting on row-level security (RLS) applies to them: no existing service, sync path or report has to change.

## Decision

### Spaces

- **What a space is:** a book or a group is a **space** (`spaces`: kind, name, currency, time zone, status, owner).
- **Members:** signed-in people hold a **role** in it (`space_members`).
  - Book roles: owner, editor, contributor, viewer, auditor.
  - Group roles: owner, chairman, treasurer, secretary, collector, auditor, member.
  - Group members without an account are not space members. They live in the group's own register (CO2).
- **Invite links** (`space_invites`):
  - 32 random bytes; only the SHA-256 hash is stored, and the token is shown once;
  - expire after 7 days, can be cancelled, and work once;
  - can be limited to one email.

  Accepting needs a sign-in. Ownership is never given by a link, and a space always keeps one owner.
- **Who creates spaces:** `SpacesService.create` is called by My Books and Cooperatives (MB1, CO1). There is no route to create a bare space.

### The space guard

Space routes carry the space id: `/api/v1/spaces/:spaceId/...`. On every request, `SpaceGuard` checks four things against the person from the server's session:
1. The sign-in is a person's own: a business session or an account session. **Shop phones (PIN sessions) and shop staff are refused.**
2. There is an **active** membership of that space.
3. The space is not closed.
4. The role holds the **permission the route names.** A route that names no permission is refused, so none is left open by mistake.

The guard then sets `SpaceContext`, and services take the space only from it.

- "Not a member" and "no such space" give the same 404, so ids can't be probed.
- A removed member is refused on their next request.
- Business routes keep `TenantGuard`. Nothing here touches a business.

### Row-level security on space tables, from the first table

- **The policy:** space tables have RLS with a policy `space_id = bukzora_space_id()`, the space named in the transaction (`app.space_id`). With no space named, nothing matches.
- **A separate database role:** services work inside a space through `SpaceDb.run(spaceId, …)`. That opens a transaction, switches to the role **`bukzora_spaces`** (`SET LOCAL ROLE`) and names the space.
  - The role does not own the tables and has neither SUPERUSER nor BYPASSRLS, so the policies bind it, in tests (PGlite), in CI and on Cloud SQL alike.
  - This avoids ADR-043's warning that RLS is silently skipped when the app connects as the tables' owner.
- **Narrow grants:** the role may read and write only the space tables, plus users' id, name and email. It cannot read business tables or password hashes at all.
- **Named paths that cross spaces,** as the owner role and always filtered by the signed-in person or a token hash:
  - the guard's membership check;
  - listing a person's own spaces;
  - opening an invite by its token;
  - writing audit events.
- **The migration** creates the role and grants it to the migrating user (`GRANT bukzora_spaces TO CURRENT_USER`). It was run in full as a non-superuser with only CREATEROLE, as on Cloud SQL, and RLS bound that user's queries in the space role.

### Audit

`audit_events` gains `space_id`. Space events have no tenant. The events so far: created, invite made, invite cancelled, invite accepted, role changed, member removed.

## Consequences

- **Every later space table** (books' entries, group collections, evidence, confirmations) gets the same policy and grant in its own migration, and is reached only through `SpaceDb.run`.
- **Tests:**
  - the tenant isolation matrix calls every space route with business B's owner's real book, as business A's owner and as an account with no business: only 404, nothing leaks, and B's space rows are unchanged;
  - `spaces.test.ts` covers the guard, invites, roles, removal, shop phones, and RLS itself: rows of only the named space, writes into another space refused, nothing with no space named, and no access to business tables.
- **The pattern is a pilot for ADR-043:** the same role-per-scope approach could later carry business tables to RLS.
- **No screens yet.** The switcher arrives with My Books (MB1), when there is a book to switch to.

## Amended 19 Dec 2026 (review of My Books so far)

- **Last owner:** removing or demoting an owner locks the space's owner rows first (`FOR UPDATE`), so two owners doing it to each other at the same moment can't leave a space with no owner.
- **Deleted spaces:** an invite to a deleted (closed) book or group no longer opens (410, `LINK_REVOKED`) and no longer shows its name.
