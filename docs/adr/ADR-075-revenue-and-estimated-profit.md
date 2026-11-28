# ADR-075: Revenue, money collected, and estimated profit only when the figures are complete

## Status

Accepted on 28 Nov 2026. Replaces the "always show profit" rule of ADR-051. ADR-051's cost coverage and cost estimates stay.

Built in two parts:

1. Revenue and money collected (this change).
2. Profit readiness and "Estimated profit" (next change).

## Context

The owner asked for clearer money words. "Sales" was used for both the act of selling and the money figure. Profit was shown even when costs or expenses were missing, so a trader could read a number that only looked like profit.

## Decision

### Revenue

- **Revenue** is the value of sales made in the period, less discounts and goods returned. It includes credit sales not yet paid, as in ordinary accounting. In the books it is net sales: sales and service income, less discounts and returns.
- Home's owner card says **Revenue today**. The Profit page, the sales report and its download, and the admin records page say **Revenue**.
- "Sales" stays the word for selling: Record a sale, the sales list, the number of sales, a staff member's "My sales today".

### Money collected

- **Money collected** is what reached the drawer, the bank or POS from customers: sales, payments on credit and job deposits, less refunds. It includes transfers waiting for confirmation.
- It is shown beside revenue and never replaces it. A credit sale is revenue on the day of the sale, and money collected on the day the customer pays.
- It comes from the books: postings of type sale, payment, job deposit and sale return, to cash, bank, POS and waiting-transfer accounts.

### Estimated profit (part 2)

- A profit figure is called **Estimated profit**, and is shown only when the period's figures are complete:
  1. **Every item sold has a cost**, or a cost estimate for the period (ADR-051).
  2. **Expenses are confirmed for each shop.** Either expenses are recorded, or the owner or a manager has said there were none. That is one tap per day, or one confirmation for a whole month. Recording an expense later in a confirmed period undoes the "none" automatically. The business is ready when every shop that traded has confirmed.
  3. **No records are waiting to be checked:** scanned or imported sales still in review, and sales from phones that have not synced.
- Until then, the number is hidden. In its place is "Profit not ready", with what is missing and a tap to fix each item.
- It stays "estimated" even when complete, because average costs, breakage and theft are not exact.
- A stock count is not required.
- The books are unchanged: only the readiness rule and the words change.

## Consequences

- An owner sees money in plain words: what they sold (revenue), what came in (money collected), and, once the figures are complete, what they made.
- Exports and other tools that read "Net sales" now read "Revenue" in the sales report download.
