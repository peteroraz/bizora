# ADR-106: Accounts without a business

## Status

Accepted on 16 Dec 2026. Task F1 of the My Books and Cooperatives plan (`docs/plans/my-books-and-cooperatives/`, #135). Builds on ADR-043 (tenant isolation) and ADR-098 (suspend and remove staff). Migration 0075.

## Context

Until now every Bukzora account belonged to a business:
- password sign-up always created an organization, a business and a branch;
- a password sign-in with no active membership was refused with `NO_MEMBERSHIP`.

Google sign-in was already different. It gave a person with no business a signed-in session with no workspace (`preauth`), sent them to `/setup`, and `POST /auth/organization` made their business there.

My Books and Cooperatives are for people who may have no business at all: a civil servant keeping personal books, a member of an adashe. They need an account that stands on its own.

## Decision

- **No new session type.** The existing `preauth` session is already a full sign-in (password or Google checked) that holds no workspace. It is now also **the account session**:
  - `TenantGuard` still refuses it on every business route, because it needs an `access` session with a live membership;
  - account routes accept it: `GET /auth/account`, `GET /auth/workspaces`, `POST /auth/organization`, `POST /auth/select-context`, and the space routes that come in F2.

  The plan named a new `account` type; reusing the existing one avoids touching token renewal, cookies and every guard, and changes nothing for business sessions.
- **Sign-up with an intent.** `POST /auth/register` takes `intent`:
  - `business` (the default) behaves as before and still needs a business name and country;
  - `my_books` or `groups` creates the account only, with no organization or membership.

  The choice is saved as `users.signup_intent` (null for everyone who signed up before). If the person ticked the Terms, the acceptance is recorded with no tenant. Their email is checked as usual.
- **Password sign-in with no business** now gets the account session and `needsOrganizationSetup`, exactly as Google sign-in already did. The web app already sends that to `/setup`. The one exception stays: a person whose only membership is **suspended** is still told so (`ACCESS_SUSPENDED`, ADR-098).
- **`GET /auth/account`** gives the signed-in person's account (name, email, what they signed up for, and their businesses), with or without a business. Shop staff signed in with a PIN are refused (403): a shop phone is shared, and personal money must not be reachable from it.
- **Screens:** none change in this step. The sign-up choice ("What do you want to do first?") is shown when My Books and Cooperatives have screens to go to (tasks MB1 and CO1), and only to people switched on for the pilot.

## Consequences

- **Removed staff** who sign in with a password now reach their own account (and `/setup`) instead of an error. They still cannot reach the business that removed them. This matches what Google sign-in already did.
- **Isolation:** the tenant isolation matrix gains a test that signs in without a business and calls every API route with another business's real ids. Every business route answers 401, and nothing leaks. Only public routes (reference lists, the address form, browser error reports) and token-based invitation routes answer otherwise.
- **Business flows** (sign-up, sign-in, workspace selection, PIN sign-in) are unchanged, and their tests still pass.
