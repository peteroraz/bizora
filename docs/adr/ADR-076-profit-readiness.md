# ADR-076: Profit readiness and expense confirmations

## Status

Accepted on 28 Nov 2026. Builds part 2 of ADR-075. Replaces the "always show profit" rule of ADR-051 on the trader's screens.

## Decision

### What "ready" means

`GET /money/profit` returns `readiness` for the period, and `ready` and `estimatedProfitMinor` for each day. The period is ready when all of these hold:

1. **Costs.** No goods line sold in the period lacks both a cost and an owner's cost estimate. `missingCostItems` counts the distinct items (by product, or by typed name).
2. **Expenses confirmed.** For every shop and every day the shop had a completed sale, an active confirmation covers that day. `expensesNotConfirmed` lists the shops and days still open. Days with no sales need nothing.
3. **Nothing waiting.** No expense in the period waits for approval (`expensesWaiting`), and the business has no offline change the server refused that is still unresolved (`offlineProblems`).

A single day is ready on the same rules, using that day's costs, confirmations and waiting expenses.

When ready, `readiness.estimatedProfitMinor` is the books' profit with any cost estimates applied. Otherwise it is null. The books' `profitMinor` is unchanged and still returned.

### Confirming expenses

- `POST /money/expense-confirmations` takes `{ period: "day" | "month", date, branchId? }`. It needs `reports.profit.read` and `expenses.record`: owner, administrator, manager and accountant. Cashiers and sales staff cannot confirm.
- A day confirmation covers that day. A month confirmation covers the 1st up to the month's end, or up to today for the current month. Confirming the current month again later extends it.
- Without a shop, every open shop the person can see is confirmed. A person tied to one shop confirms only that shop.
- A future day is refused.
- Each confirmation records whether the period had any expenses ("none" or "that's all"), who confirmed it, and when. It is written to the audit log (`expenses.confirmed`).
- **Undone by a later expense.** Recording an expense, approved or waiting, for a date inside a confirmed period sets `undone_at` and the expense id on that confirmation, and audits `expenses.confirmation_undone`. Rows are never deleted.
- Table `expense_confirmations` (migration 0055). There is one active confirmation per shop, period kind and start date.

### Screens

- **Profit page.**
  - When ready: "Estimated profit" (or "Estimated loss"), with a note that costs are averages and unrecorded losses are not in it.
  - When not ready: "Profit not ready" and a checklist:
    - items with no cost, with a link to add costs or estimates;
    - expenses not confirmed, with a button ("No expenses that day", "That's all the expenses that day", or "November's expenses are complete");
    - expenses waiting for approval;
    - offline changes that need a decision.
  - "Made on goods sold" shows only when ready. The day-by-day list says "Not ready" for days that are not.
- **Home and Money.** "Estimated profit today" when ready. Otherwise a short form of the same checklist, with the confirm button.
- **Cash count.** After a count is saved, owners and managers are asked whether the shop spent money on anything else today, with the confirm button and a link to record an expense.
- **Admin portal.** Labels the figure "Profit in the books", and says whether the owner sees estimated profit or "Profit not ready".

### Limits

- The server cannot see sales still on a phone that has not synced. Only offline changes it refused are counted.
- A stock count is not required.

## Consequences

- No trader sees a profit figure built on missing costs or missing expenses.
- Owners have a new daily habit: one tap, on Home or at the cash count. A month can be confirmed in one tap.
- Revenue and money collected (ADR-075, part 1) do not depend on readiness.
