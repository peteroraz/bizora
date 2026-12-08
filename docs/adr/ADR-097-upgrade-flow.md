# ADR-097: Upgrade requests at a set price, accepted terms, payment evidence and a reviewed upgrade

## Status

Accepted on 8 Dec 2026. Replaces the offer and "I've paid" steps of ADR-088. Plans, prices and subscriptions stay as in ADR-087.

## Context

The owner of Bizora asked for an upgrade flow where:
- a business sees the set price as soon as it picks a plan and a length;
- staff get the whole request in a notification that opens the request, the business and everything Bizora has on it;
- nothing the business sent can be changed by staff;
- staff make the offer with one button, and the owner gets Bizora's bank details, payment conditions and refund policy, and accepts them before paying;
- the owner sends what they paid, how they paid and a photo or PDF of the evidence;
- recording the payment fills in from what the owner sent, with the evidence on screen;
- "Upgrade plan" opens a review of the whole request with only Confirm and Reject; a rejection goes back to payment review;
- super admins and a new Auditor role can see who handled each step.

Under ADR-088 staff typed the offer (plan, length, price, message), and the owner only tapped "I've paid".

## Decision

### The request
- **Plans without a price are not offered.** The owner picks a plan and a length, sees each price, and the total.
- **The request keeps the plan's name and price at that moment** (`plan_requests.plan_name`, `price_minor`, `currency`). A later price change does not change it. Requests from before this change have no price; they can only be closed, and the owner can ask again.

### The offer
- **Make offer has no fields.** The offer is exactly the request, valid for 7 days (`PLAN_OFFER_DAYS`), and carries the terms version in use. It needs Bizora's bank details and a current price for the plan.
- **If the offer ends,** the owner can ask for a new one. The request goes back to "new".

### Terms
- **Payment conditions and the refund policy are versioned** in `billing_terms`. Only super admins write a new version, with a reason, and it is in the staff log.
- **The owner must accept the offer's version** before the bank details are shown and before evidence can be sent. Who accepted it, and when, is kept on the request.
- **Version 1 is a draft written for the owner to review.** It must be read by a lawyer before Bizora takes real payments.

### Evidence
- **The owner sends** amount, method, day paid (not in the future), reference, note, and a JPEG, PNG or PDF of at most 2 MB. Photos are shrunk on the phone first.
- **Evidence is stored in `plan_request_evidence`** and is never edited. Its status moves through waiting, sent back, recorded and rejected.
- **Staff open the file from the request.** Each view is on the timeline.

### Staff steps
1. **Send back** (with a reason): the evidence is marked sent back and the request returns to "offer sent". The owner sees the reason and sends again.
2. **Record payment**: the payment is recorded exactly as sent. Staff confirm they have seen the money in Bizora's account. A payment below the offer cannot be recorded.
3. **Upgrade plan** opens a read-only review:
   - **Confirm** starts the subscription (source "payment", starting after any current plan);
   - **Reject**, with a reason, voids the payment and returns the request to payment review.
- **Two people:** whoever recorded a payment cannot confirm or reject it, unless they are a super admin. The page says when one person did both.
- **Every step is an event** in `plan_request_events`: requested, opened, offer sent, terms accepted, payment sent, new offer asked, sent back, evidence viewed, payment recorded, upgrade confirmed or rejected, cancelled, closed. Super admins and auditors (`upgrades.audit`) see this timeline. Money changes also go to the staff log as before.

### Roles and notifications
- **New role: Auditor.** Looks at businesses, people, plans and billing, the staff log, and every upgrade timeline. Changes nothing.
- **Staff notifications** (`admin_notifications`) are shown under a bell in the portal and emailed. Each carries the request's details and opens the request. New requests and payments to check go to everyone with `billing.manage`.

## Consequences

- Staff can no longer give a custom price in an offer. A discount means changing the plan's price before the owner asks, or a payment recorded on the business page outside this flow.
- The owner's request is the record. Staff cannot correct it; a wrong request is closed and the owner asks again.
- A second Finance person (or a super admin) is needed to switch plans on. With one Finance person, the super admin confirms.
- Migration 0072 adds the tables and columns. Old requests stay readable.
