# ADR-088: Asking to upgrade, Bizora's offer, and payment receipts

## Status

Accepted on 4 Dec 2026 (patch 2b). Builds on ADR-087 (plans, payments and subscriptions sold by hand). The offer and "I've paid" steps are replaced by ADR-097 (8 Dec 2026); receipts stay as here.

## Context

Bizora sells plans by hand, with no payment gateway. The owner asked for:
- a way for traders to ask to upgrade;
- a way for Bizora to answer with the plans available, what each gives, the price and for how long;
- a way for Bizora to switch the plan on once the money arrives.

The trader also needs to know where to pay, and should get a receipt.

## Decision

### The request
- In Settings › Plan, an owner (anyone who manages business settings) taps **Ask Bizora to upgrade**.
  - They may pick a paid plan and a length, or leave both to Bizora, and say what they need.
  - They see each paid plan by what it allows (shops, staff, shop phones, photo reads), **never by price**: Bizora answers with the price.
- A business has **one open request** at a time, enforced by a partial unique index. Requests are numbered `R-<n>`.
- The owner can cancel it.

### The offer
- Finance or a super admin answers in Admin › Upgrades with:
  - a plan;
  - a length (1, 3, 6 or 12 months);
  - a price: the **list price** unless they type another one, and both are kept;
  - how many days it is valid (1–30);
  - an optional message.
- A new offer replaces the last one, which is kept, marked withdrawn.
- The owner is told three ways:
  - in the app (notification `plan.offer`);
  - on their phone (ADR-083);
  - by email (`plan_offer`; email never blocks the offer).
- Notifications carry the plan name and request number, **no amounts** (ADR-016). The amount is on the Plan screen and in the email.
- With the offer, the owner sees **Bizora's bank details**: bank, account name, account number, a note, and `R-<n>` to put in the transfer description.

### "I've paid"
- While the offer is valid, the owner taps **I've paid**, with an optional bank reference. Admin › Upgrades lists these first.
- After the offer ends, the owner is asked to get a new one instead.

### Switching the plan on
- Unchanged from ADR-087: staff record the payment, with proof, and switch the plan on.
- Switching on any plan for the business marks its open request **done**, in the same transaction, and tells the owner (notification `plan.started`, with the end date).
- Requests are closed with a reason when answered another way.

### Bizora's details (`billing_settings`, one row)
- Fields: company name, address, billing contact, bank, account name, account number (digits only), and a note for payers.
- Changed by Finance or a super admin, with a reason, in Admin › Upgrades. The change is logged.

### Receipts
- A PDF per payment (A5, DejaVu fonts, like sale documents), numbered with the payment's `P-<n>`. It shows:
  - Bizora's company details;
  - who paid, the date, the method and the reference;
  - the plan and dates it paid for, once used;
  - the amount.
- Owners download receipts for payments that stand, from their plan history. Bizora staff can also download void payments, marked VOID. Each staff download is logged.
- A payment from another business answers "not found".

### Logs
- New Staff log actions: `billing.offer_sent` (price and list price), `billing.request_closed`, `billing.settings_changed`, `billing.receipt_downloaded`.

## Consequences

- An upgrade can be done end to end in the app with no WhatsApp back and forth, though WhatsApp still works.
- Admin staff are not notified of new requests outside the Upgrades page; they check it daily, and the Upgrades nav sits at the top of Billing.
- Reminders before a plan ends, the "plan ended" banner and a payments report come in patch 2c.
