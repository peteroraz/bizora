---
id: stock-fix-stock-values
title: Fix stock values, or start an item's stock afresh
short: "If the stock value at cost looks wrong, open the product and correct what the stock cost. To start again, reset the item, or all stock in the shop, and record it afresh."
module: stock
roles: [OWNER, ADMINISTRATOR, MANAGER]
screens: [/app/stock, /app/stock/[id]]
asks:
  - my stock value does not add up
  - stock value at cost is too low
  - why is my stock valued at half the price
  - opening stock had no cost
  - reset stock
  - clear all stock and start again
  - correct the cost of my stock
  - stock value wrong after changing cost price
related: [stock-product-page, stock-count-your-stock, stock-record-a-delivery, stock-add-products]
---
Owners, administrators and managers can put stock values right. Every fix shows in the product's history, and past sales never change.

## Why a stock value can look wrong

- **Stock added with no cost counts as nothing.** If opening stock was entered without a cost, it was valued at ₦0.
  - **Now:** when the first delivery with a real cost comes in, that stock takes the same cost. The history shows a **Cost filled in** line.
  - **Stock entered before this change:** it may have been averaged with the ₦0 stock, so its value is too low. Correct it as below.
- **Changing the cost price does not change stock you already have.** The cost price is what Bukzora uses when no cost is given.

The **Stock** page tells you how many products in stock have no cost yet.

## Correct what the stock cost

1. Open the product in **Stock**.
2. In **Correct the stock value**, enter **What one cost** and choose the unit.
3. Say why, then tap **Correct the value**.

The stock here is valued at that cost, and it becomes the product's cost price. The history shows **Value corrected**, with the change.

## Reset one item

1. Open the product.
2. Tap **Reset this item** and say why.
3. Tap **Yes, reset**.

**What is cleared:**
- the stock and stock value in this shop;
- batches and serial numbers in this shop;
- the selling price, cost price, low-stock warning and reorder levels.

Prices are shared by all your shops, so they are cleared everywhere.

**What stays:** the name, category, description, photos, history and past sales. Then record the stock with its cost, and set the prices again.

## Reset all stock in a shop

At the bottom of **Stock**, tap **Reset all stock**, say why, and type **RESET**. Every product in this shop is reset as above.

## Good to know

- **A reset waits for unfinished counts and transfers.** If a stock count is not finished, or stock is on its way to or from the shop, finish or cancel it first.
- **Requests waiting for approval are turned down.** Stock changes waiting for a manager on a reset item are turned down, so old figures don't come back.
- **Profit is not affected.** In the books, a reset or a value correction counts as fixing how the stock was set up, like opening stock. It never shows as a profit or a loss.
- Sales and staff roles can't reset stock or correct its value.
