# ADR-092: Orders from Bizora Online, saved with a number and made into sales

## Status

Accepted on 6 Dec 2026. Builds on ADR-079 (the order list sent on WhatsApp), ADR-080 (enquiries), ADR-070 (held sales) and ADR-016 (sales desk, cashier and store keeper).

## Context

- A customer builds a list on the storefront and sends it on WhatsApp (ADR-079). Bizora kept nothing of it.
- After agreeing items, quantities, price and payment in the chat, staff typed the sale again from the chat.
  - Nothing tied the sale to the online order, so the owner could not see what Bizora Online brings in.
  - A lost chat meant a lost order.
- The owner asked that customers give their phone number with the order.

## Decision

### The customer
- **Send on WhatsApp** on the order list now asks for:
  - their name and phone (read as the business's country unless it starts with +);
  - agreement to be contacted (the order is kept 12 months).
- The order is saved first, with a number per business: **W-1001**, W-1002….
- WhatsApp then opens with the same message as before, plus "Order W-1001".
  - It opens in place of the page: a new window opened after waiting for the server is often blocked.
- Items are named by their link. The server takes the name, unit and shown price from the storefront, never from the phone. Items no longer listed are left out; the same item twice is one line.
- If saving fails (no network, too many orders, the server), **Send on WhatsApp without saving** sends the old message. The customer is never stuck.
- Guards, as for enquiries (ADR-080):
  - a box people never see;
  - a minimum time;
  - at most 5 orders a day from one phone and 60 an hour to one business.
  - A robot's order is not kept, and the answer looks the same.

### Who sees orders
- The same people as enquiries: the owner, managers and the people the owner ticked to get storefront enquiries.
- Never PIN staff on a shared shop phone.
- They get an alert, "New order from your Bizora Online page: W-1001, Emeka Obi: 2 Rice 50kg".
- The menu item is now **Orders and enquiries**, with Orders first.
  - Tabs: Open, Sold, Closed. An open order older than a week is marked "Over a week old".
  - Each order shows the items, the total the customer saw (or that some items had no price), where the customer came from, **Reply on WhatsApp**, **Call** and **Close, no sale** (or **Open again**).

### Making the sale
- **Make the sale** (people who can sell) puts the order into the quick sale as a held sale (ADR-070) and opens it:
  - the order's items at today's prices, in their units;
  - the customer, found by phone, or added as a new customer by people who may add customers;
  - the note "Bizora Online order W-1001".
- Staff change what was agreed in the chat (quantities, price, payment), then save as any sale. In the desk flow it goes to the cashier, who takes payment and sends the receipt on WhatsApp, then to the store keeper, who gives out the goods. Price checks and credit rules are unchanged.
- The sale carries `online_order_id`. In the same transaction the order becomes **sold**, with the sale and who made it.
- A second sale from the same order (two staff at once, or an offline sale arriving late) is kept and counted as Bizora Online; the order stays with the first. Sales are never refused because of their order.
- A cancelled sale gives its order back as open. A sold order cannot be closed.
- An order id from another business is ignored: the sale is saved, not linked.

### Reports
- The sales report shows "From Bizora Online orders: N sales, ₦X" for the period, from completed and paid sales, as the rest of the report. The spreadsheet download has the same line.

### Keeping and deleting
- Table `online_orders` (migration 0068): name, phone, items as chosen, total shown, number, status, sale, who handled it.
- Orders older than 12 months are deleted when orders for that business arrive or are opened, as enquiries.
- The tenant matrix covers `PATCH /api/v1/online-orders/:id`.

## Consequences

- Staff no longer retype orders, and the owner sees what Bizora Online sells.
- The customer types a name and phone once per order. They are not remembered on the phone yet.
- The privacy notice should mention orders (name, phone, items, kept 12 months, seen by the business), as for enquiries. The legal text awaits the lawyer's review.
- Not done:
  - assigning an order to one person;
  - delivery tracking;
  - a payment link in the WhatsApp message.
