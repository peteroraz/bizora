# 4. Delivery roadmap and task breakdown

**How tasks are run:**
- **One task is one pull request against `main`,** never stacked. Each keeps CI green: lint, typecheck, test, build, audit, e2e, help check and the isolation matrix.
- **Merging and releasing:** the owner merges. A merge deploys staging only. Production needs the owner's go-ahead.
- **The pilot switch:** new screens stay hidden behind the per-user switch (F3) until launch, so half-finished work never reaches traders.
- **Sizes:** S ≈ 1 day, M ≈ 2–3 days, L ≈ 4–5 days of work, including tests and help.

## Phase 0: plan (this PR)

| ID | Task | Deliverable | Acceptance |
|---|---|---|---|
| P0 | Plan documents | `docs/plans/my-books-and-cooperatives/` | Owner reviews and approves; open questions answered |

## Phase 1: foundation

| ID | Task | Depends on | Size | Deliverable | Acceptance and tests |
|---|---|---|---|---|---|
| F1 | **Accounts without a business** | P0 | M | The existing `preauth` session becomes the account session; `register` with `intent`; password sign-in with no business gets it, as Google already did; `GET /auth/account`; ADR-106. The sign-up choice screen moves to MB1 and CO1, when it has somewhere to go | Existing business sign-up and sign-in e2e unchanged. New tests: account session refused on every business route (isolation matrix); password sign-in with no business works; shop PIN sessions unchanged |
| F2 | **Spaces and SpaceGuard** | F1 | L | `spaces`, `space_members`, `space_invites`; `SpaceGuard`, `SpaceContext`; permission codes in contracts; RLS on space tables through the non-owner role `bukzora_spaces` and `app.space_id`; `space_id` on audit events (moved here from F6); ADR-107. The switcher moves to MB1, when there is a book to switch to | Isolation matrix extended: user A cannot read, write or list user B's space by id, by list, by invite token or by sync; removed member loses access on the next request; staff PIN refused; RLS test that a query without `app.space_id` returns nothing |
| F3 | **Plans per product and pilot switch** | F2 | M | `space_plans` and `space_plan_prices` apart from business plans (ADR-108); `user_plans`; `user_features`; `usage_daily` and daily limit checks; Admin: My Books and Cooperatives plans with limits and prices (groups by the year), per-person switch and My Books plan. Paying for groups through the upgrade flow moves to CO12 | Business plans, limits and upgrade e2e unchanged; daily limit tests including the day boundary in the time zone and simultaneous use; Admin e2e for prices and the switch |
| F4 | **Evidence store and receipt reading** | F2; owner applies Terraform | L | Terraform: private evidence bucket, service-account access, lifecycle off; `evidence_files`, `evidence_links`, `evidence_extractions`; upload (content type from bytes, 10 MB cap, sha256 dedupe), stream, receipt reading with per-field confidence; ADR-109 (amends ADR-018 for receipts). Voice records move to MB3, with the voice screen | Unit tests: fields not validated become `missing`; amounts parse to bigint; future dates refused. A 30-receipt test set from the main banks and fintech apps (fake data) with accuracy measured per field; no invented values allowed in the set. Isolation: one space can't stream another's file |
| F5 | **Confirmation links** | F2 | L | `confirmation_requests`, `confirmation_answers`, `confirmation_devices`, `link_reports`; public page (`/c#token`; 15 KB of its own JavaScript on Next.js's shared code), answer flow, nonce, one answer, expiry and revoke, device evidence, optional GPS, Report this link; ADR-111. The printable acknowledgement moves to MB4; the retention job and IP area lookup come later | Tests: token stored only as hash; double submit gives "already answered"; expired and revoked links refused; answer bound to the snapshot hash; rate limits; no account numbers in the snapshot; e2e of the public page on a phone-sized screen; privacy notice text present |
| F6 | **Notifications for people** | F2 | M | `account_notifications` and `account_push_subscriptions`, apart from business notifications (ADR-112); `/me/notifications` and phone alerts for a person with or without a business; first kinds: confirmation answered, someone joined, removed. Offline saving for spaces moves to MB2, with its first real operation | Business notifications and alerts unchanged; alerts carry no amounts; only the person's own notifications; isolation matrix entries |

**Parallel work:**
- F1 and the receipt test set (part of F4) can start together.
- F4, F5 and F6 can run in parallel once F2 is merged.

## Phase 2: My Books

| ID | Task | Depends on | Size | Deliverable | Acceptance and tests |
|---|---|---|---|---|---|
| MB1 | Books | F2, F3 | M | `books`, categories by type, people; create, rename, archive, delete-if-empty; My books home at `/me` with notifications and phone alerts; the My Books sign-up link (`/register?start=books`) and the switch between shop and books for switched-on people (ADR-113). Help moves to MB2, with a My Books help module | Limit on number of books; currency fixed; e2e create and archive |
| MB2 | Records | MB1 | L | `book_entries` (ADR-114); Money In, Money Out, Expense, lend, borrow, paid back; correct, remove and move by cancelling records; history and totals; search. Help moved to before the pilot, as its own small guide | Immutability trigger test; correction keeps both rows; totals exclude cancelled pairs; move counted once; same record sent twice saved once; bigint everywhere |
| MB2b | Records with no network | MB2, F6 | M | Records typed with no network wait on the phone and go to the same address when the network is back (no second endpoint; the record's id makes it safe, ADR-115); My Books screens open with no network; refused records are shown with the reason until removed | Offline record syncs once after a retry; a record made offline for an archived book is shown as refused, never dropped |
| MB3 | Upload Receipt and voice | MB2, F4 | M | Upload, read, check form with "Please check" marks, duplicate warning, Android share target, iPhone upload help; voice record (the `money_record_voice` reading, audio not kept); receipts kept through corrections and moves (ADR-116). Receipt files kept on the phone to upload later: not yet | e2e with a fixture receipt and a mocked model; scan limit reached still allows typing; share target manifest test |
| MB4 | Request Confirmation in My Books | MB2, F5 | S | Button on Money Out records; WhatsApp share; answer shown on the record; pending list; show my receipt; printable acknowledgement; a record's waiting link is cancelled when it is corrected, moved or replaced (ADR-117) | e2e: make link, answer it in another browser context
| MB5 | Reports and downloads | MB2 | M | Summary, by category, by person, owed; search; CSV, printable statement, evidence ZIP | Totals match a hand-made fixture; CSV opens with the right columns; ZIP holds the originals byte for byte |
| MB6 | Pilot measures for My Books | MB2 | S | Admin measures section: active people, records, scans, links and answer rates; Costs page per space | Admin e2e |
| MB7 (2b) | Shared books | MB2 | M | Invite by email or link; roles; who-added-what | Isolation tests per role; contributor same-day correction rule |

### Phase 2 review (25 Dec 2026)

Every item in the My Books MVP list (document 6, section 6.1) is delivered, in #145–#164:

- **More than planned:**
  - receipts kept on the phone with no network (#164, ADR-128), which MB3 had left for later;
  - AI credits per month (#154, ADR-120) in place of the daily receipt and voice limits;
  - the screen lock and "Confirm it's you" (#159, #160), which cover My Books too.
- **Changed from the plan:**
  - help is its own My Books guide and Help screen (#162, ADR-127), not part of MB2;
  - `source` on records is set from the reading only from #165 on.
- **One gap the pilot needed:** the short in-app question at week 2 and week 4 (section 6.2, "Feedback"). Added as MB8.
- **Not done, as planned:** MB7 shared books (2b). The invite API exists, with no screens.

| ID | Task | Depends on | Size | Deliverable | Acceptance and tests |
|---|---|---|---|---|---|
| MB8 | Pilot question | MB6 | S | One question after 2 and 4 weeks with a book, "How is My Books going?", with an optional comment; Not now counts as an answer; answers and comments in Admin › Pilot measures (ADR-129) | API: due at day 14 and 28 only, once each, latest week only, only with My Books on; e2e: the card, answered once |

## Phase 3: Cooperatives

| ID | Task | Depends on | Size | Deliverable | Acceptance and tests |
|---|---|---|---|---|---|
| CO1 | Groups and rules | F2, F3 | M | `coop_groups`, `coop_rule_versions`; set-up wizard by kind and label; profile; "run or join a group" in the sign-up choice (ADR-131). Inviting the second officer moves to CO2, custom round dates to CO3 | Rule validation tests; versions immutable |
| CO2 | Members | CO1 | M | `coop_members`, private details, numbers, paste-a-list import, roles for officers, the second officer's invite link from set-up; the `/join` page for space invites (ADR-132). The refusal before two officers is in place for CO5 to call | Member limit; officer roles; import refuses bad phones and reports them; recording a contribution is refused until the group has two active officers with accounts |
| CO3 | Rounds and what is owed | CO2 | M | `coop_rounds`, `coop_obligations`; scheduled job; due list; arrears; custom round dates (ADR-134). Penalties as charges move to CO5 with payments | Rounds made once per date (idempotent job); rule change applies from its date only; arrears worked out, never typed |
| CO4 | Group ledger | CO1 | M | `coop_accounts`, journal tables, balance trigger, posting service (ADR-135). No screens: CO5 onwards post through it | Trigger refuses unbalanced and edited entries; every posting rule in section 3.6 has a test |
| CO5 | Record contribution and verify | CO3, CO4, F6 | L | Collections (offline), verify and reject, allocations (oldest first, chosen rounds, advances), reversals with approval; five numbers on screen (ADR-136). Penalties as charges in their own step (ADR-137): added by the treasurer, never by themselves; paid after rounds unless recorded for the penalty; waived with a reason. Choosing rounds on screen later | Separation of duties test; reported never posts; verified posts once; offline collection syncs once; part, advance and lump-sum allocation tests |
| CO6 | Hand-overs | CO5 | S | Collector to treasurer or bank; collector balances report. Also the treasurer's cash to the bank; confirming waits for the money to be checked (ADR-141) | Confirmed by someone else; collector balance equals the ledger |
| CO7 | Payouts (rotating) | CO5 | M | Payout order and swaps, approval, pay with evidence, shortfall, member acknowledgement via F5 | Approved is not paid; pay requires evidence; shortfall recorded as is |
| CO8 | Withdrawals and exit (savings) | CO5 | M | Request, entitlement workings, review, approve, pay, settle | Entitlement test table from the rules; requester can't approve; nothing pays itself |
| CO9 | Approvals and disputes | CO5 | M | One approvals list; votes; disputes | One- and two-approver rules; vote by requester refused |
| CO10 | Member views and statement links | CO5 | M | My groups for members with accounts; claim invite; statement links (≤ 60 KB page) | Member sees only their own amounts; names only if the group allows; link expiry and revoke; opening logged |
| CO11 | Reports and downloads | CO5–CO8 | M | Every report in section 1.4, CSV and printable | Fixture of the 20-member adashe reconciles to the kobo |
| CO12 | Group plans and payment | F3, CO2 | M | Group plan pick (smallest band that fits), annual offer and the upgrade flow extended to groups; lapse rules | e2e upgrade for a group; lapsed group is read-only after grace; statement links still work |
| CO13 | Pilot measures for Cooperatives | CO5 | S | Admin measures: groups, members, collections, time to verify | Admin e2e |

## Phase 3b: linking

| ID | Task | Depends on | Size | Acceptance |
|---|---|---|---|---|
| LK1 | Send to group from My Books | MB2, CO5 | S | Becomes a reported collection; sending twice refused; status flows back |
| LK2 | Keep in my books | MB2, CO10 | S | Copy marked "copy of group record"; never counted in the group twice |

## Phase 4: loans and guarantors (after the lawyer review)

| ID | Task | Size |
|---|---|---|
| LN0 | Lawyer review of group lending, guarantor wording and DEON position; ADR | external |
| LN1 | Loan products in the rules, application and eligibility | M |
| LN2 | Guarantors: signed-in acceptance with device evidence | M |
| LN3 | Approval, disbursement with evidence, schedule, ledger | L |
| LN4 | Repayments (reported → verified), overdue, penalties, restructuring | L |
| LN5 | Loan reports and statements | M |

## Phase 5: later, only on evidence from the pilot

- Phone codes.
- SMS or WhatsApp reminders through a provider.
- Bank statement import, then automatic matching.
- Budgets and repeating records.
- AI insights.
- A native app for iPhone sharing.

## Order and rough total

```
P0 → F1 → F2 → { F3, F4, F5, F6 } → MB1 → MB2 → { MB3, MB4, MB5, MB6 } → My Books pilot
                                    → CO1 → CO2 → CO3 → CO4 → CO5 → { CO6 … CO13 } → Cooperatives pilot
                                                                     → LK1, LK2
```

| Stage | PRs | Rough time |
|---|---|---|
| Phase 1 | 6 | 3–4 weeks |
| Phase 2 (without 2b) | 6 | 2–3 weeks |
| Phase 3 | 13 | 5–7 weeks |
| Phase 3b | 2 | 1 week |
| Phase 4 | 5 + review | 4–5 weeks after the review |

The owner's order is **My Books first, then Cooperatives** (document 6). Cooperatives work can start on CO1–CO4 while the My Books pilot runs.

## Delivery controls

- **Definition of done for every task:**
  - migrations;
  - unit and API tests;
  - e2e for any new screen;
  - isolation matrix entries for any new route;
  - help article and Pidgin text;
  - ADR when a decision is made;
  - CI green.
- **Money changes** get a test with amounts above 2^53 kobo, to prove no JavaScript number slips in.
- **Each phase ends with a short review** against this plan before the next starts. Changes to the plan are made in these documents in the same PR.
- **`bukzora-status.md`** in the project is updated after each merge.
