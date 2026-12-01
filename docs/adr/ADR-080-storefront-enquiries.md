# ADR-080: Enquiries from Bizora Online storefronts

## Status

Accepted on 1 Dec 2026. Builds on ADR-078 (storefront) and ADR-077 (staff in one place).

## Context

The owner asked for customers to request details with a small form: name and phone needed, location and comment optional. Enquiries must reach only the owner, managers and anyone the owner chooses when setting up that staff member.

## Decision

### The form
- An **Ask us a question** button on the storefront, and **Request details** on each item page (the item is attached). The form loads only when tapped.
- Fields: name and phone needed; where they are and a message optional; a tick box agreeing to be contacted, which says Bizora keeps the message for 12 months.
- The phone is read as the business's country unless it has a country code, so numbers from any country work, as in #97. A wrong number is explained under its box.
- `?via=` from the shared link is kept, so the owner sees where the customer came from ("Came from Instagram").

### Who receives them
- The owner and managers always. Anyone else when the owner ticks **Gets storefront enquiries**, either when inviting them or later in their row on the Staff screen. Administrators are included only when ticked.
- New columns `memberships.receives_enquiries` and `invitations.receives_enquiries`, copied when an invitation is accepted. Changing the choice needs no new sign-in. It is logged with the person's other changes.
- People on a shared shop phone (PIN staff) cannot receive enquiries: customers' details should not sit on a shared phone.
- Only people with a business covering the storefront's business get them.

### What they get
- An in-app alert ("New enquiry from your storefront: Bola Ade: Rice 50kg") that opens **Enquiries**, a new menu item shown only to those people.
- **Enquiries** has New and Handled tabs. Each enquiry shows name, phone, the item, the message, where they are and where they came from. Actions: **Reply on WhatsApp** (a greeting naming the item is ready), **Call**, **Mark handled** (records who and when), and **Save as customer** (for those who may add customers, linked to the enquiry).
- Phone alerts (push) need VAPID secrets and come separately.

### Abuse and limits
- A hidden box robots fill in, and a minimum time to fill in the form (2.5 seconds). Either one means nothing is kept, but the answer looks the same, so robots learn nothing.
- At most 3 enquiries a day from one phone number to one business, and 60 an hour to one business. Each says plainly what to do instead (message on WhatsApp, try later).
- **No limit per address.** Every visitor reaches the API through the web server, so the API sees the web server's address for all of them, and a limit per address would count all visitors together. The same applies to the sign-in limits that exist today: they may count visitors together. This needs checking on staging (what address the API sees for a request through the web server) before relying on any limit per address.

### Keeping and deleting
- Table `online_enquiries` (migration 0060), with the item's name kept, so the enquiry still reads right if the item is removed.
- Enquiries older than 12 months are deleted whenever enquiries for that business arrive or are opened. Bizora has no timer jobs yet.
- The tenant matrix covers `PATCH /api/v1/enquiries/:id`. The list is always of the person's own business.

### Menu
- `enquiries` is added to the menu items list and to every existing business (migration 0060), next to Bizora Online.

## Consequences

- Owners get customer details they can act on, without customers needing WhatsApp.
- The privacy notice should mention storefront enquiries (name, phone, location, message, kept 12 months, seen by the business). The legal text is a draft awaiting the lawyer's review in any case.
- Follow-ups: phone push alerts; checking which address the API sees (see above); assigning an enquiry to one person, if owners ask for it.
