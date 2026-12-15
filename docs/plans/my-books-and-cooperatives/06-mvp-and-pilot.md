# 6. MVP, pilot and open questions

## 6.1 What ships first

**The owner's order:** **My Books first** (smaller, useful alone, and it builds the shared parts), then **Cooperatives**.

### My Books MVP (end of Phase 2, without 2b)

**In:**
- accounts without a business, and the switcher;
- books with types and categories;
- Money In, Money Out, Expense, lend, borrow, paid back;
- correct and move;
- offline records;
- Upload Receipt with reading and "Please check", and Android sharing;
- voice records;
- Request Confirmation with device evidence;
- reports, search, CSV, printable statement, evidence ZIP;
- free plan with daily limits;
- help and Pidgin.

**Out:** shared books (2b), budgets, reminders, insights.

### Cooperatives MVP (end of Phase 3)

**In:**
- rotating and savings groups;
- members without accounts;
- rounds and arrears;
- record contribution (offline) → verify;
- hand-overs;
- payouts with evidence;
- withdrawals and exit;
- approvals and disputes;
- member views and statement links;
- reports and CSV;
- annual group plans through the upgrade flow.

**Out:** loans and guarantors (Phase 4), reminders by SMS or WhatsApp.

## 6.2 Pilot plan

| | My Books pilot | Cooperatives pilot |
|---|---|---|
| Who | 20–30 people, starting with owners and staff of the businesses already in the business pilot, plus their contacts | 3–5 real groups: one weekly adashe, one daily collector, one cooperative or workplace thrift |
| How long | 4 weeks | 8 weeks (two monthly cycles) |
| How switched on | Per person in Admin (F3) | Per group owner in Admin; group plan free during the pilot |
| Support | Help articles, Zora, and Call today in Admin extended to the new products | A set-up call with each organiser; a visit or call to each collector in week 1 |

**What is measured:**

| Measure | Target that says "go on" |
|---|---|
| People who add records in 3 of the 4 weeks | ≥ 50% |
| Receipts read with no field wrongly filled | ≥ 95% (wrong is worse than empty) |
| Fields left for checking that were right | Tracked, to tune confidence |
| Confirmation links answered | ≥ 40% within 3 days |
| Groups whose verified totals match their own paper or WhatsApp records at month end | All of them, or the difference explained |
| Time from collection to verification | Median under 2 days |
| Cost of AI reads per active person per month | Under a set figure the owner agrees before the pilot |
| Support questions per person | Falling week by week |

**Feedback:** a short in-app question at week 2 and week 4, and calls with organisers. Findings go into `bukzora-status.md` and change Phase 5 priorities.

**The business pilot continues meanwhile:** Call today (#134) helps there. New work must not slow down fixes for business pilot traders. Business pilot bugs come first.

## 6.3 Assumptions

- Groups keep using their own bank accounts and cash. Bukzora only records.
- Most members use Android phones and WhatsApp. Many organisers keep lists in WhatsApp or notebooks today.
- Password and Google sign-in are enough for the pilot. People without email are reached by statement links.
- Personal books stay free during the pilot. AI reads are capped by daily limits.
- Naira first; currency per space leaves room for others.
- The current Cloud SQL tier is enough through the pilots.

## 6.4 Risks

| Risk | Effect | Response |
|---|---|---|
| Receipt reading is wrong on some bank layouts | People save wrong amounts | Fields not sure are marked; nothing is guessed; test set grows with real (consented) failures |
| Organisers find verify-after-report too slow | They skip Bukzora | One-tap verify list; an option for an organiser who is the only officer to verify their own reports, clearly marked "not checked by a second person" |
| Members without phones or WhatsApp | They can't see statements | Treasurer prints statements |
| Cost of AI reads | Free plan becomes costly | Daily limits; Costs page; the owner can change limits without code |
| Legal points | Launch delayed | Lawyer review runs during Phase 1–2, before any public launch |
| Shared parts slow down business work | Business pilot suffers | Additive changes only; business e2e must stay green; business fixes first |
| Scope creep | Plan slips | Phase 5 list holds new ideas until pilot evidence |

## 6.5 Open questions for the owner

1. **Single-officer groups:** many small adashe have one organiser who collects and checks. Allow "verified by the same person, marked as not checked by a second person" (recommended), or always require a second officer? If allowed, the reporter ≠ verifier rule in documents 1, 3 and 5 becomes "unless the group has a single officer", and the record shows it.
2. **Member names:** should members see other members' names and payout order by default? (Recommended: on for rotating groups, off for savings groups.)
3. **Group plan prices:** how many member bands, and what annual price for each? These are set in Admin, but the first figures are needed for the pilot offer.
4. **Daily AI limits for the free My Books plan:** 20 receipt scans and 20 voice records a day (recommended), or another figure?
5. **Lawyer:** who reviews, and when? Recommended before the Cooperatives pilot, and again before Phase 4.
6. **Pilot groups:** which groups and people should be invited first?
7. **Pidgin:** should group kinds keep local names (ajo, esusu, adashe, alajo) with plain meanings beside them (recommended), or use plain names only?
