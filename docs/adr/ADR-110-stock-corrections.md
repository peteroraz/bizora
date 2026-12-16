# ADR-110: Stock with no cost, correcting stock values, and resetting stock

## Status

Accepted on 16 Dec 2026, after a pilot business reported that its stock position did not add up. Migration 0079.

## Context

Vigofoods entered 50 cartons of Indomie as opening stock **with no cost**. Bukzora valued them at ₦0. Two days later, 50 more came in at ₦15,000 a carton, and the weighted average became (₦0 + ₦750,000) ÷ 100 = **₦7,500**. Every later movement used ₦7,500, so 10 cartons on the shelf showed a stock value of ₦75,000.

Changing the product's cost price to ₦14,500 did not help: the cost price is only the fallback for stock with no cost given. The Stock page said "every product added up" with no word about products counted at nothing.

The owner asked for:
- a way to **reset** an item, or all stock, to start afresh, by owners and managers;
- keeping names, categories, descriptions, dates and past sales.

The owner's decisions (16 Dec 2026):
- a reset clears **every number** (stock, value, selling price, cost price, low-stock level, reorder levels);
- "reset all" is for **the shop you're in**;
- in the books, a reset is **fixing the setup**, not a loss;
- the other fixes are wanted too.

## Decision

### Stock with no cost no longer pulls the average down

- **Tracking it:** `stock_balances.uncosted_quantity` records how much of a shop's stock came in at no value. The migration fills it for stock already on hand with no value at all.
- **Valuing new stock:** stock coming in with no cost given is valued at the average of the *costed* stock only, or else the product's cost price. Uncosted stock no longer counts in that average.
- **Filling in the cost:** when the first delivery or opening stock with a real cost arrives, the uncosted units take that cost. This is a separate **"Cost filled in"** movement (`revalued`, reason `cost_filled`) that names the delivery, posted against capital.
- **Stock leaving** takes its proportional share of uncosted units, consistent with weighted-average costing.

### Correcting the value of stock on hand

- **The action:** `POST /stock/revalue`. The person gives the cost of one unit, in any of the product's units, and a reason.
- **What it records:** the stock on hand in this shop is valued at that cost, as one **"Value corrected"** movement (`revalued`, quantity 0) with the change in value and the reason.
- **The cost price:** it becomes the product's cost price, which is recorded as a product change.
- **On the product page:** it shows the current value per unit, any uncosted units, and a note when the cost price differs from the value per unit.

### Resetting

- **One item** (`POST /stock/reset`), in this shop:
  - stock and stock value go to nothing, as one **"Stock reset"** movement (`reset`);
  - batches are emptied (each recorded against the movement), and serial numbers still here become `cleared`, with an event;
  - pending stock requests are turned down;
  - the product's selling price, cost price, low-stock level, last purchase costs and reorder rules (this shop's and the business-wide one) are cleared, recorded as a product change with the reason.

  Prices are shared by all shops, so the screen says they are cleared everywhere.
- **All stock in this shop** (`POST /stock/reset-shop`): the same for every stock product. It needs the word **RESET** typed and a reason, and is one transaction.
- **Refused while work is unfinished:** a stock count in progress in the shop, or a transfer on its way to or from it, would bring old figures back. A reset is refused until it is finished or cancelled.
- **What stays:**
  - the name, category, description, photos and dates;
  - every earlier movement, including the reset itself;
  - **past sales, with their prices and costs.**

### In the books

Resets, value corrections and filled-in costs are all **set-up corrections**. They go against **capital**, as opening stock does (stock ↔ capital), so they never show as a profit or a loss. Re-entering stock afresh as opening stock puts value back the same way.

### Who

- A new permission, `stock.correct`, for owners, administrators and managers only.
- Correcting a value also needs `prices.cost.read`.
- The Stock page tells people who can see costs how many products in stock have no cost yet.

### Also fixed

A product's photo count read "3 of 2" when photos added before the Free plan limit exceeded it. It now reads "3 photos".

## Consequences

- **Fixing a Vigofoods-style mistake:** either correct the value to ₦14,500 a carton (+₦70,000 against capital), or reset and enter the stock again. Their past profit is not rewritten.
- **The database:**
  - two new movement types, and the quantity and direction checks now allow a zero-quantity `revalued` movement;
  - the `cleared` serial status;
  - a stock-balances column.
- **Tests:**
  - `stock-corrections.test.ts`:
    - the Indomie case (₦15,000, not ₦7,500);
    - the cost price used for stock with no cost given;
    - a value correction;
    - a reset (prices, reorder rules, history, the sale untouched, capital lines, starting afresh);
    - counts block a reset;
    - RESET typed for a whole shop;
    - roles;
    - balanced books.
  - e2e `stock-corrections.e2e.ts`: correct, reset one, reset all.
