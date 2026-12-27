# ADR-125: The Bukzora screen lock

## Status

Accepted on 24 Dec 2026, from the owner's request of the same day. It is the first of two parts:
- this one: the screen lock, the Bukzora PIN, fingerprint or face, and "Where you're signed in";
- the next: "Confirm it's you" before important actions, alerts to the owner, and no approving your own request.

Builds on ADR-010 (staff PINs and shop phones), ADR-026 (sign-in renewal) and ADR-105 (offline).

## Context

Shop phones lock to the staff list after 5 minutes without a tap (ADR-010). Everyone who signs in with an email, Google or a username did not have that:
- they stayed signed in for 7 days;
- there was no screen lock;
- nothing checked it was them before an approval or a change.

Anyone near an unlocked phone or computer could approve credit, change a price or reset stock in the owner's name.

The owner decided:
- the screen locks after **5 minutes** without a tap, and the owner can change that;
- by default **each person chooses** how to open it, but the owner can require one way for the whole business.

## Decision

### The lock is kept by the API, per sign-in

- A new table, `sign_in_locks`, has one row per sign-in (a session family). The sign-in renews its 15-minute pass, but stays one row.
- While `locked_at` is set, `SessionService.requireIdentity` answers **423 SCREEN_LOCKED** to everything except:
  - the lock's status;
  - opening the lock;
  - locking;
  - signing out.

  Every guard goes through it, so nothing in the business or My Books can be read or changed while locked, from any tab. That includes a renewed pass.
- The phone decides when to lock:
  - no tap for the business's minutes, counted across tabs;
  - "Lock now";
  - coming back to a page last touched too long ago.

  It covers the screen and tells the API. What was on the screen stays underneath, so a half-typed sale is not lost.
- A page opened while locked shows the lock screen alone. The business layout renders it instead of sending the person to sign in. Opening the lock loads the page.
- **Shop phones are left as they are.** A session tied to a shop device never locks this way; it goes back to the staff list as before.

### What opens it

| Way | How it is checked |
|---|---|
| **Fingerprint or face** | A passkey on the device (WebAuthn, user verification required). Bukzora keeps only its public key (`user_passkeys`). Each request has one challenge, for 5 minutes |
| **Bukzora PIN** | 4 to 6 numbers, not all the same and not a straight run. Kept as an argon2id hash (`user_unlock_pins`). It only opens the lock: it can't sign anyone in |
| **Password** | The sign-in password. It always works, so nobody is shut out by a phone without a fingerprint reader |

- **5 wrong tries in a row end the sign-in**, everywhere it renewed to. The person signs in again with their password.
- **The owner's rule** is set in Settings › Security › Screen lock for everyone, by the owner or an administrator (`tenant.manage`):
  - `organizations.screen_lock_minutes`, from 1 to 30, 5 at first;
  - `organizations.unlock_method`: **each person chooses** (`any`), **fingerprint or face only** (`passkey`) or **Bukzora PIN only** (`pin`).
- In My Books, with no business, each person chooses their own minutes (`users.screen_lock_minutes`).

### Setting it up needs proof it's them

Setting or changing the PIN, or adding or removing a fingerprint, needs one of these:
- a sign-in in the last **10 minutes**;
- the lock opened in the last **5 minutes**;
- the **password**, typed then.

Someone who finds an open phone can't set their own PIN on it. A person who signs in with Google and has no password is asked to sign in again.

When someone moves into a business (choosing a workspace, or making a new business), that is a new sign-in family. A late request from the old page then can't end the new one (ADR-026). Its lock row is carried over with when the sign-in really began, so moving doesn't make it look fresh.

Each step is written to the audit log:
- the lock: locked, opened, a wrong try, "confirmed it's me";
- set-up: PIN set or removed, fingerprint added or removed;
- the business's rule, with before and after;
- a sign-in ended from another device.

### With no network

- **PIN:** the phone keeps a PBKDF2 check of the PIN (150,000 rounds, salted), never the PIN. It is made each time the PIN is set or opens the lock online. With no network the PIN is checked against it, and 5 wrong tries sign the phone out.
- **Fingerprint or face:** the phone asks its own authenticator, using the passkey ids it saved, and opens when the person's finger or face matches.
- **Password:** needs the network.
- **When the network is back:** if the API still has the sign-in locked, the next request shows the lock again. If the phone locked with no network, it tells the API.

The offline PIN check can be attacked by someone with the phone's browser storage and the time to try every PIN. That is acceptable: it only opens the screen of a phone they already hold, and the API's own lock still holds.

### Where you're signed in

- Settings › Security, and **Account** in My Books, list every sign-in with:
  - the device in plain words ("Android phone, Chrome");
  - when it began and when it was last used.
- Each other sign-in has **Sign out** (`POST /api/v1/auth/sessions/:id/revoke`), and **Sign out everywhere else** stays.
- The sign-in in use is signed out with Sign out, not from the list.

### Smaller choices

- A note after sign-in offers to set up fingerprint, face or a PIN, and goes once one is set. "Later" hides it for a week.
- The lock screen loads after the page, so the quick sale screen's first script is unchanged.
- All lock data kept on the phone is forgotten at sign-out.

## Consequences

- Nobody can use someone's open Bukzora after the business's minutes. The owner decides how strict that is.
- **The phone decides when to lock; the API keeps it locked.** A person who tampers with the page can stop it locking, but they are already the person signed in. The threat here is someone else at an open phone.
- People who sign in with Google and set up nothing are asked to sign in again to open the lock. The set-up note and Settings encourage them to set up fingerprint or a PIN.
- New tables `user_unlock_pins`, `user_passkeys` and `sign_in_locks`, with columns on `organizations` and `users` (migration 0087).
- New dependencies: `@simplewebauthn/server` and `@simplewebauthn/browser`, which is loaded only when fingerprint or face is used.
- **Next part:** "Confirm it's you" before important actions. It will reuse the same unlock check, and `opened_at` as the proof for a short burst of approvals.

## Amended 25 Dec 2026 (rate limit)

The screen lock's routes (`/api/v1/auth/screen-lock/*`) are no longer behind the sign-in rate limit, which is counted per network address (20 a minute in production). The status is read on every page load, and the phones of a shop often share one address, so a busy shop could use up the limit: people couldn't unlock for up to a minute, and sign-ins failed. Every route needs a sign-in already, and guessing is stopped by the lock itself (5 wrong tries end the sign-in). Signing in, signing up and password resets stay limited.
