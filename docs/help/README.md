# Bukzora help articles

These articles are what Zora, Bukzora's assistant, knows about using Bukzora (ADR-095, ADR-096). Zora finds the answer by matching the question's words against each article's title, `asks` lines and text, so good `asks` lines, in the words traders really use, matter as much as the steps. They are also Bukzora's public guides at `/guide` and the user manual at `/guide/manual` (ADR-099). Write them for traders: plain words, the exact names of buttons and screens, and short steps.

## When to change them

- **A screen changes, or a new one is added:** update the article that lists it under `screens`, or write a new one.
  - `pnpm help:check` fails in CI when a screen under `/app`, or under `/me` for My Books, has no article.
  - It also fails when a screen changed on a branch but its article did not.
- **Nothing a trader sees or does changed** (a refactor, a fix with no visible change): add this line to a commit message instead:
  ```
  Help-unchanged: <why>
  ```

## Format

One article per task, in the folder for its part of the app:

```markdown
---
id: sales-record-a-sale            # unique, lower-case words joined by -
title: Record a sale               # what the person wants to do
short: "Tap New sale, pick what the customer is buying, then choose how they paid."   # the answer in one or two plain sentences (up to 220 characters)
module: sales                      # home, sales, jobs, stock, customers, debtors, money, staff, online, enquiries, reports, settings, my-books
roles: [OWNER, ADMINISTRATOR, MANAGER, SALES, CASHIER]   # or: all
businessTypes: all                 # or a list: shop, market-stall, wholesale, pharmacy, fashion, electronics, building, food, services, other
screens: [/app/sales/new]          # every screen the article explains
asks:                              # how people ask about it, in their own words (at least three)
  - how do I record a sale
  - how I go sell for customer
  - where do I put what I sold
related: [sales-receipts]          # other article ids
broad: true                        # only for overviews that touch many subjects (first week, words, problems); leave out otherwise
---
One or two sentences on what this is for.

## Steps

1. Open **Sales**, then tap **New sale**.
2. …

## Good to know

- …
```

Rules:
- **`short` is what Zora says first,** and what the guides website shows under the title (ADR-099). Write it as you would say it to a trader at the counter: what to tap, where. Use the exact button and screen names, without bold.
- **Bold** the exact words on a button, tab or field, so they match the screen.
- Say who can do it when a role matters ("Only the owner or an administrator can…").
- Give no figures or prices that change. Link to the screen instead.
- Don't promise features that are not built. Say plainly what Bukzora does not do yet, when people often ask for it.

## My Books

Articles for My Books (ADR-127) go in `my-books/` with `module: my-books`. They are written for anyone keeping track of their own money, not for traders, and never mention a business. The business Zora leaves them out, and the help in My Books (`/me/help`) answers only from them and from articles that list a `/me` screen, like the account and the screen lock. Add questions people ask in My Books to `MY_BOOKS_QUESTIONS` in `packages/help/src/zora-questions.ts`: each one must be answered first by the right article.
