# ADR-090: Deliveries and counts add new products; photo and voice reads stop when used up

## Status

Accepted on 5 Dec 2026. Builds on ADR-018 (AI capture), ADR-033 (stock lists by voice, photo or file) and ADR-074 (imported sales add new items).

## Context

- A new owner often starts with **Say or snap stock** or **Record a delivery**. Both turned down every name that was not already a product, with "Fix the name to match one". Only **Import or snap products** could add products, and nothing pointed there.
- A supplier's invoice often brings goods the shop has never stocked, so the same problem came back after setup.
- A name written a little differently ("Rice 50 kg" for "Rice 50kg") was turned down too, with no hint of the product meant.
- On every photo and voice screen, **Record voice note** and **Photo, scan or voice note** still worked when the day's reads were used up.
  - A read that failed still used one of the day's reads, but the screen kept showing the old number.
  - So an owner could see "1 read left today", try, and be told there were none.

## Decision

### Names not in your products
- A delivery or stock list check returns `newItems`: each unknown name once, with:
  - the rows it is in;
  - how many over those rows, and in which unit;
  - for deliveries, the cost of one unit when every row gives a cost;
  - an existing product with a similar name, if there is one (the same rule as ADR-074).
- There are three choices for each name:
  - **Add as a new product.** Only for deliveries and counts, and only for people who may manage products (`products.manage`). Store keepers cannot.
  - **Same as [similar product].** The rows are taken as that product. Offered on every stock list.
  - **Fix the name in the rows.** The rows stay as errors until the name is changed.
- The check suggests "same as" when a similar product exists, else a new product where one may be added, else fixing the name.
- **A save adds only the products the person chose.** A save that does not name an unknown name treats it as "fix", so nobody adds a product they have not seen. This is the same rule as ADR-074.
- Names match with other spacing or a full stop at the end, as sales imports do. Before, only the case was ignored.

### What a new product gets
- It is counted in the unit of its first row, and every row for it must use that unit.
- It keeps stock and is a physical item. The person may give a selling price per unit; it can be left empty and set later.
- **From a delivery:** the product is made first in the same transaction, then the delivery brings its stock in like any other.
  - Its cost comes from the delivery.
  - What is owed to the supplier is recorded as before.
  - A delivery that waits for approval still waits; only the product is made at once.
- **From a count:** the product is made with what was counted as its opening stock, with no cost.
  - A new product may be counted in one row only.
  - Its row does not wait for approval, because opening stock is the same as adding a product with stock today.
- Goods that are damaged, missing, found or moved must already be products. Only "same as" is offered there.

### Empty product list
- **Say or snap stock** shows "You have no products yet" when the business has none.
- It points to **Import or snap products**, whose heading now says you can say your products as well as snap them.

### Reads left
- The photo and voice buttons stop when no reads are left today, and the screen says "No reads left today. Type the rows, or try again tomorrow."
- After a failed read the screen asks the server again for what is left. After a "no reads left" answer, it shows none.
- A failed read still counts. The read is counted before the model is called, so parallel requests cannot go over the limit. Not counting failures would let repeated failures run up model costs with no cap.

## Consequences

- An owner can set up from a delivery or a shelf count by voice. Typos in names no longer block a list.
- Products added this way have no photo, barcode, pack or category until the owner adds them.
- Products added from a count have no cost until a delivery or an edit gives one. Profit says their cost is missing (ADR-051).
- Sales imports keep their own choices (product, service or typed item, ADR-074); stock lists use the new set.
