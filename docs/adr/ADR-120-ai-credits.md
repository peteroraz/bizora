# ADR-120: AI credits

## Status

Accepted on 23 Dec 2026, from the owner's decisions of the same day. Replaces the reads-a-day limits of ADR-033 and ADR-090 for businesses, and the receipt reads and voice records a day of ADR-108 and ADR-116 for My Books. Builds on ADR-093 (cost monitoring) and ADR-119 (faster voice reads). Migration 0085.

## Context

Reads were counted, so every read counted the same. In fact a 3-minute voice note costs Bukzora about six times a short one, and a long list read from a photo more than a single receipt. The owner asked to charge by what reads use instead.

Raw tokens are not something traders understand, and they aren't priced alike: Gemini 3.1 Flash-Lite charges $0.25 per 1M text tokens sent, $0.50 for sound, and $1.50 for tokens back.

What a read costs, for a shop with about 150 products, at list prices:

| Read | Cost |
|---|---|
| Short voice sale (10 s) | $0.0008 |
| Photo of a receipt or list | $0.0014 |
| 1-minute voice list | $0.0023 |
| 3-minute voice note | $0.005 |

The fixed part of each read is our instructions and the shop's product names.

## Decision

### What a credit is

- **One credit is $0.001 of Google's price for a read's tokens**, about ₦1.40 at ₦1,370 to the dollar. A short voice sale is about 1 credit, and an average read about 1.5.
- Each read's cost is worked out from the tokens Google reports for it, at the prices on Admin › Costs (`ai.input`, `ai.output`, and the new `ai.audio`). When Google's price changes, staff change it there and credits follow.
- Sound is reported apart for business reads and My Books voice records. Without a price for sound, it is priced as text.
- Costs are kept in nanodollars (`bigint`), never JS numbers. People see whole credits: used rounded up, left rounded down.

### How many, and when

- Business plans set `ai_monthly_credits`:
  - Free 200;
  - Growth 1,500;
  - Business 4,500;
  - any other plan 45 for each read a day it had.

  Plans already switched on (`subscriptions.limits`) and numbers set for one business (`limit_overrides`) were converted the same way. Admin edits all of them.
- My Books plans set `ai_credits_per_month`: 300 on the free plan. It replaces `receipt_scans_per_day` and `voice_records_per_day`. Group plans keep their receipt reads a day until groups are built.
- **Credits are per business**, in every shop, not per shop. Reads a shop a day are still counted (`ai_usage`) for Bukzora's own view in Admin, and no longer limit anything. `AI_DAILY_CAPTURE_LIMIT` no longer limits anything either; it is still accepted, so existing deploy settings work.
- **They renew on the 1st of each month**, on the calendar of the business (its first business's time zone) or of the person's book. Unused credits do not carry over (owner).

### At the end of the month's credits (owner)

- A read may start while any credit is left. It always finishes, even if it ends a little over: that is the grace.
- After that, new reads are refused with `AI_CREDITS_USED` (402) and say when credits renew. Typing still works, and the buttons are disabled until the 1st.
- While a read is under way, 3 credits are held for it (`ai_credits.reserved_nanos`). The check and the hold are one statement, so reads at the same moment can't all take the last credits. The grace is therefore at most what one read costs, plus anything held when it started.
- A read that fails costs nothing. Google may still bill Bukzora for it, and the Costs page still shows it.

### Warnings

- A warning goes out once a month at 80% (`ai.credits_low`) and once when none are left (`ai.credits_out`).
  - For a business, to its owners, in the app and as a phone alert.
  - For My Books, to the person.
  - Each warning is claimed by the first read that crosses the line, so it is sent once.
- The capture bar shows the credits left this month, "Only N left" when low, and the renewal day when none are left.
- Settings › Plan shows "N of M used. Renews on …". Admin › Business › Limits shows credits used this month.

## Consequences

- Long recordings and big lists use more of a business's allowance than short ones, as they cost more.
- The Free plan can cost Bukzora at most about ₦275 a business a month in AI, Growth about ₦2,050 and Business about ₦6,200, at today's prices. My Books can cost about ₦410 a person.
- The Costs page still prices all tokens sent at the text price. The cost report doesn't yet split sound out, so it slightly understates voice reads; credits don't.
- The Terms of use still say "a set number of reads a day" (section 6). Changing accepted Terms is left to the owner and the legal review, with a new Terms version if needed.
- Tests: `ai-credits.test.ts` (prices, rounding, months), `capture.test.ts` (grace, refusal, warning), `capture-stream.test.ts` (reads at the same moment), `evidence.test.ts` and `book-receipts.test.ts` (My Books), plan and Admin tests, and `stock-new-products.e2e.ts`.
