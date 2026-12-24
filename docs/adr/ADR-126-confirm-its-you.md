# ADR-126: Confirm it's you, owner alerts, and nobody approving their own request

## Status

Accepted on 24 Dec 2026. This is the second part of the security work the owner asked for that day; the first part is ADR-125, the screen lock. The owner accepted my recommended list of actions.

## Context

The screen lock (ADR-125) covers an open phone after a few minutes. Inside those minutes, and on shared shop phones, anyone at the device can still act in the signed-in person's name. Three gaps remained:
- important changes ran without checking who was there;
- the owner didn't hear when someone else made one;
- nothing stopped a person approving what they had asked for themselves.

## Decision

### "Confirm it's you" before important actions, checked by the API

- A route marked `@ConfirmItsYou(action)` runs only when the sign-in was confirmed in the last **2 minutes**. Confirmed means one of:
  - the lock was opened;
  - "Confirm it's you" was answered;
  - the person signed in (on a shop phone, the staff PIN sign-in).
- Otherwise the route answers **428 CONFIRM_ITS_YOU**, with the action named, and nothing runs.
- The check is a global interceptor. It runs after the guards, so the person and their permissions are already known. It runs before the handler.
- **2 minutes** is short enough that a phone left on the counter is not open for long. It is long enough that approving three counts in a row asks once.
- On the phone, `api()` sees the 428 and shows the confirm screen:
  - it is the lock screen in another mode, with **Cancel** instead of Sign out;
  - when the person confirms, the same request is sent once more;
  - if they cancel, the caller gets the 428 and says "Confirm it's you to …".
- **What confirms it:** fingerprint or face, the Bukzora PIN, or the password, under the business's rule (ADR-125). On a **shop phone**, only the **staff PIN** of whoever is signed in. The phone is shared, so its owner's fingerprint would prove nothing. Five wrong tries end the sign-in, as for the lock.
- **With no network** these actions can't run anyway, so confirming asks for the network.

### The actions

| Kind | Actions |
|---|---|
| Approving | Deliveries and stock changes, counts (both kinds), transfers between shops, expenses, bank transfers, staff login requests, a shop phone held for wrong PINs |
| Money and records | Cancelling a sale, a customer's payment, an expense, a money movement or a supplier entry; taking goods back; resetting stock; correcting the stock value; a product's **price or cost** (only when it changes, not its name); price lists; a customer's credit; correcting, removing or moving a My Books record; deleting a book |
| Who can do what | Inviting staff; changing a member's role, shop or status; adding, stopping or restarting PIN staff; a new staff PIN; giving or resetting a staff login; adding or removing a shop phone; members of a book; the screen lock rule; letting someone work outside opening hours; closing a shop |
| Where customers pay | The words on receipts and invoices (receipt message, invoice message, terms), which carry the account to pay into. Only when they change, not the colours or logo |
| Taking data out | The business's records; My Books' spreadsheet, statement and receipts ZIP |

- **Making a sale never asks.** Selling must stay fast; a cashier is never slowed down.
- **Downloads the browser fetches by itself**, such as the receipts ZIP, can't show a confirm screen. The phone first calls `POST /api/v1/auth/screen-lock/confirmed`, which asks, and then hands the link to the browser inside the 2 minutes.

### The owner is told

- When someone other than the owner completes one of these actions in a business, every owner gets an **owner alert**:
  - in Notifications and as a phone alert;
  - it says who did what ("Bola changed a product's price or cost") and opens the right screen.
- **No alert for:**
  - approvals, which are everyday work;
  - the owner's own actions;
  - My Books, which has no owner to tell.
- The alert says nothing of amounts or names in the records, like other notifications (ADR-016).
- Changes to receipt and invoice words add "Check the account number".

### Nobody approves what they asked for themselves

- Approving a delivery or stock change, a count (both kinds), a transfer or an expense is refused with **403 OWN_REQUEST** if the approver is the one who asked.
- **The owner is the one exception.** In a business of one, nobody else could approve, and nobody stands above the owner.
- Today, roles that can approve don't usually create requests. The rule closes the gap left when someone is promoted while their request waits, and it guards custom roles to come.

## Consequences

- An open phone or a shared shop phone can't be used to cancel sales, change prices, move money or change staff in someone else's name.
- People confirm a few times a day at most. Approving in a row asks once.
- A test helper (`stale`) moves a sign-in back in time to prove the check. Ordinary tests run within 2 minutes of signing in, so they are unaffected.
- A new notification kind, `owner.alert`, with flat wording keys (`owner_alert_<action>`) so phone alerts find their words.
- **Not covered:** a bank transfer confirmed by the person who recorded the sale. Only roles that can see the bank confirm transfers today. To revisit if cashiers ever can.
