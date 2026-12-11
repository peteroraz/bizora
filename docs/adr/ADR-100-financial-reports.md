# ADR-100: Financial reports from the books

## Status

Accepted on 11 Dec 2026. Builds on the double-entry books (ADR-012), Money › Profit (ADR-028, ADR-038, ADR-075, ADR-076), Debtors (ADR-019) and Suppliers (ADR-029). It replaces the "Reports is coming soon" placeholder.

## Context

The owner put financial reports next on the roadmap, before Pidgin and Advanced Zora, and chose on 11 Dec:
- **all four groups in the first release:**
  - profit and loss with stock value;
  - what the business owns and owes;
  - money in and out;
  - how long people have owed;
- **Free plans get profit and loss only;** paid plans get every report.

Bizora already keeps double-entry books for every sale, payment, expense, stock movement and money move, with a trial balance. What was missing was a way for a trader to read them, to show a bank, a partner or an accountant.

## Decision

### One screen, five reports
**Reports** (`/app/reports`) has a tab for each report, in a trader's words:

| Tab | What it is | Plan |
|---|---|---|
| **Profit and loss** | Sold, discounts, returns, revenue, what the goods cost, made on goods sold, POS cash-out fees, each running cost, profit or loss, beside the period before. Also money collected, and money in that is not from sales. | Every plan |
| **What you own and owe** | The balance sheet on any day: what the business has, what it owes, and the owner's share. | Paid |
| **Money in and out** | Cash flow for cash, bank and POS together: the start, money in and out by cause, the end. Month by month for a year. | Paid |
| **Who owes, how long** | Customers' debts and what is owed to suppliers, by how late: not due, 1–30, 31–60, 61–90, over 90 days, or no pay day set. | Paid |
| **Stock value** | Each product on the shelf at cost and at selling price, for one shop or all. | Paid |

- **Periods:** week, month or year, moved with ‹ ›, as in the sales report. A period still running ends today.
- **Every report downloads as a spreadsheet** (`/api/v1/reports/<report>.csv`, formula-safe).
- **Every report prints, or saves as a PDF,** through the browser. The app's menus are hidden when printing.

### The same numbers everywhere
- **Profit and loss is built from Money › Profit itself,** run for this period and the one before, so the two can never disagree. That includes how money not from sales is kept out of profit (ADR-038), and whether profit can be trusted yet (missing costs, running costs waiting or not confirmed, sales made offline that could not be saved). The report says which of these applies.
- **What you own and owes sums every account in the books up to the day:**
  - every account lands on one side:
    - assets go to what the business has (cash per shop, bank, POS and transfers on the way, customers who owe, stock, jobs in progress);
    - liabilities go to what it owes (suppliers, customers' money paid ahead, money held that is not from sales);
    - equity goes to the owner's share, with profit so far worked out from the income and expense accounts by the same rules as profit;
  - so both sides match whenever the books balance, and the report says so.
- **Money in and out reads the money accounts** (cash, bank, POS, transfers waiting).
  - Each book entry's change is placed by its cause, using the drawer's existing cash-flow kinds.
  - An entry that only moves money between the business's own drawers, bank and POS is shown apart, as neither in nor out.
  - At the start, plus in, less out, equals at the end.
- **Who owes:**
  - customers come from the same open sales as Debtors;
  - suppliers come from the same entries as Suppliers, with payments clearing the oldest debt first (`ageOf`, beside `owedOf`).
- **Stock value** comes from the same stock balances as Stock. Stock below zero counts as none. Products held with no cost or no price are counted and named.

### Who sees what
- **Reports needs `reports.profit.read`:** owners, administrators, managers, accountants and auditors. Stock value also needs `prices.cost.read`.
- **Paid reports need the plan feature `advanced_reports`.** Without it the API answers `PLAN_FEATURE` (402), and the screen explains the report with a link to Settings › Plan.
- **Someone tied to one shop:**
  - sees profit and loss, stock value and customers' debts for their shop only;
  - does not see what is owed to suppliers;
  - does not see the two whole-business reports, what the business owns and owes, and money in and out.
- **A shop of another business is refused** (404 `BRANCH_NOT_FOUND`), and the routes are in the tenant isolation test.

### Removed
The coming-soon placeholder (`/app/[module]`) is gone. It existed only for Reports.

## Consequences

- **The balance sheet's "profit so far" runs from the first entry,** because Bizora does not close years. A year-end close (moving profit to "Profit kept from before") can come later without changing the report.
- **Who owes, how long is for today.** Ageing on a past day would need the history of each sale's balance.
- **Exports are CSV and print-to-PDF.** A designed PDF statement, for example for a bank, can come later.
- **Pidgin wording for these screens** comes with the Pidgin work.
