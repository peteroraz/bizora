# ADR-089: Reminders before a plan ends, Ending soon, and the payments report

## Status

Accepted on 4 Dec 2026 (patch 2c). Builds on ADR-087 (plans sold by hand) and ADR-083 (phone alerts).

## Context

- Plans end on their date by themselves (ADR-087). Owners need warning before that happens, and a clear notice after.
- Bizora's staff need to see who to call before a plan ends, and how much money came in each month.
- Cloud Run gives the API no CPU between requests, so nothing in the API can wake up by itself.

## Decision

### Daily run
- **Cloud Scheduler** calls `POST /api/internal/v1/plan-reminders/run` every day at 08:00 Africa/Lagos, with 3 retries.
- The call carries a shared secret in `x-bizora-cron` (Secret Manager `bizora-cron-secret`, made by Terraform; `CRON_SECRET` on the API).
- Without it, or with no `CRON_SECRET` set, the route answers "not found". No sign-in, cookie or staff session can reach it.
- The secret also sits in the job's settings and in Terraform state, like the other generated secrets.
- Google-signed OIDC tokens were considered. They would need the API to check Google's keys on a public service for one daily call; the shared secret matches ADR-082.

### Who is reminded, and when
- Each business's own day is used (its time zone), as for the plan in force.
- A plan in force is reminded **7, 3 and 1 days before its last day, and on its last day**. The owner gets a notice the **day after it ended**.
- No reminder when:
  - another plan follows it (renewed);
  - Bizora ended it early (staff told the owner).
- Each reminder is claimed in `plan_reminders` (subscription, days before) before it is sent, so a retry or a second run sends nothing twice.
- A missed day is not caught up; the next reminder in the list follows.
- Owners are told three ways:
  - in the app (`plan.ending`, `plan.ended`);
  - on their phone (ADR-083), sent at the end of the run's request;
  - by email (`plan_reminder`; email never holds up the run).
- Notices carry the plan name, the end date and "today", "tomorrow" or "in N days", filled in by the API. They carry no amounts.
- Notifications and phone alerts now fill in a plan notice's words: plan, request number, end date and "when". Before, only the sale number, name and summary were filled in.

### Banner and the Plan tab
- `GET /api/v1/plan` adds two facts:
  - `next`: a plan that starts later, meaning renewed;
  - `ended`: a plan that ended in the last 14 days, while nothing else is in force.
- People who run the business see a banner at the top of every screen while either of these is true:
  - the plan ends within 7 days and has not been renewed;
  - the plan ended in the last 14 days.
- The banner is drawn on the server, so the quick sale screen's JavaScript does not grow.
- Settings › Plan shows the next plan, or that the plan ended.

### Admin › Payments (Finance and super admins)
- **Ending in the next 14 days:** businesses whose latest plan ends soon with nothing after it.
- **Ended in the last 14 days:** businesses back on Free.
- **Money received:**
  - totals per month by the day paid, summed by Postgres on bigint kobo;
  - each payment, with the plan it paid for;
  - void payments listed, not counted;
  - at most 24 months at a time.
- **CSV download**, for Excel and Google Sheets:
  - a byte-order mark so ₦ and names show correctly;
  - amounts as plain numbers;
  - text that starts like a formula is made safe.
  - Each download is in the Staff log (`billing.payments_exported`).

## Consequences

- After `terraform apply`, the job runs daily. It can also be run by hand from Cloud Scheduler ("Force run"). Running it twice the same day is safe.
- An owner whose plan ends with no reminder (for example, a plan of 2 days) still gets the ended notice and the banner.
