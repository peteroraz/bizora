# ADR-093: What Bizora costs, by day, business and activity

## Status

Accepted on 7 Dec 2026. Builds on ADR-018 (AI capture), ADR-037 (admin portal and staff abilities) and the Terraform deployment.

## Context

The owner asked what Bizora costs to run, by day, week, month and year, and what each business uses for each thing it does. The cost model showed that AI reads (photo and voice) are the cost that grows fastest. Before this, nothing recorded tokens, requests or storage per business, and Google's bill was only visible in the console, for the whole project.

Two kinds of figure are needed, and neither is enough alone:

- **Google's real bill.** It is exact, but per service and per day only. It cannot say which business caused it.
- **What each business uses.** It can be measured in Bizora as it happens, but only as an estimate priced at list prices. It misses fixed costs such as the database and the always-on server.

## Decision

### Measuring, in the API

- A middleware puts every request in a **meter scope** (AsyncLocalStorage).
  - The tenant guard, and the storefront for public visits, write the business into it.
  - When the response finishes, one request is counted: server time, bytes sent, and an area taken from the path (sales, stock, storefront, admin, jobs…).
- **Other activities are counted where they happen**:
  - AI reads, with tokens sent and back from Vertex's `usageMetadata`, and failed reads too;
  - emails;
  - PDFs;
  - phone alerts;
  - storage once a day, as the size of each business's rows.
- Counts are added up in memory and **written every 30 seconds** to `cost_usage_daily`, one row per Lagos day, business, activity and detail.
  - The buffer is also written on shutdown. Metering never fails a request. On a database error, the rows not yet written are kept for the next flush.
  - Requests with no business (sign-in, admin, jobs) go to "Bizora itself".
- **Units are stored, and so is the cost.** Cost is worked out in picodollars with `BigInt` and stored as nanodollars, from `cost_rates`.
  - `cost_rates` holds a USD price per unit, with the day it applies from.
  - Changing a price **prices every day since then again** from the stored units, and is audited.
  - No JavaScript number is used for money.

### Google's bill, from BigQuery

- Terraform creates the `bizora_billing` dataset and gives the API's service account the right to read it.
  - Billing export itself is turned on once in the console (docs/runbooks/costs.md).
- A Cloud Scheduler job, `bizora-costs`, runs at 06:30 Lagos time. It:
  - writes the meter;
  - measures storage;
  - reads this project's bill for the last five days by Lagos day and service. Amounts are read as `NUMERIC` strings and turned into micro-dollars exactly. The job replaces those days in `cost_google_daily`, because Google keeps adding late usage.
- Without billing export the source is empty. Google's part is then estimated as measured activity plus Google fixed costs, and the page says so.

### Fixed costs

`cost_fixed` holds monthly costs paid to Google or others (GitHub, email, domains…), with start and end days. Each is spread evenly over the days of its month. Google fixed costs are left out on days that Google's bill covers.

### Showing it

The admin portal has a **Costs** page for staff with `costs.read` (super admin, finance, operations). It shows:

- totals for a day, week, month or year: Google, other services, and measured;
- a chart of the last 30 days, 12 weeks, 12 months or 3 years, with a table of the figures;
- each business's measured activity, its share of the rest, and its total, with a page per business by activity;
- Google's services, and the fixed costs.

**The share of the rest** is total minus measured, split between businesses by their share of measured cost.

`costs.manage` (super admin, finance) can change prices, add, change or remove fixed costs (removal needs a reason), and read the bill now. Every change is in the staff audit log.

Owners do not see any of this.

## Consequences

- AI reads per business can now be seen, which is needed before deciding on caps for paid plans.
- Measured costs are estimates at list prices. They will not match Google's bill line by line, and the page labels which figure is which.
- Measuring adds a timer and an in-memory add to each request, plus one batched upsert every 30 seconds per instance.
- Storage is measured as row size, without indexes or files. Photos in Cloud Storage are not yet counted per business.
- Billing export only fills days from when it is turned on, so past months show estimates.
