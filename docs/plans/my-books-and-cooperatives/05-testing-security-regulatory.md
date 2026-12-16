# 5. Testing, security and regulatory review

## 5.1 Test strategy

| Level | What | Where |
|---|---|---|
| Unit | Allocation, entitlement, posting rules, rule validation, extraction validation, limit counting, token handling | `apps/api/src/**.test.ts` (PGlite) |
| API integration | Every route: permissions, separation of duties, idempotency, offline sync, immutability triggers | `apps/api` tests on PGlite and real Postgres in CI |
| Isolation matrix (blocking) | Every space route, link route and sync type, tried with another person's ids, a removed member, a staff PIN session and an account session on business routes | Existing matrix, extended |
| e2e (Playwright) | Each new screen on a phone-sized screen, offline flows, public pages in a fresh browser, Admin screens | `apps/web`, `apps/admin` |
| Money | Fixtures that reconcile to the kobo; amounts above 2^53 | Unit and API |
| Receipt reading | A test set of about 30 fake receipts in the layouts of the main banks and fintech apps; accuracy per field; **no invented values** | Run on demand and before changing models |
| Performance | Lists with 10,000 records per book and a group with 500 members and 2 years of daily rounds | API tests with timings |
| Budgets | New record screen ≤ 120 KB JS; public link pages ≤ 60 KB | Build check, like the Quick sale budget |

### The brief's scenarios, as end-to-end fixtures

1. **20-member weekly adashe:** ₦5,000 each, one payout a week. Includes one late payer, one part payment, one payout swap. The pot and every member reconcile after 20 rounds.
2. **100-member monthly cooperative:** savings, with 3 withdrawals (one exit) and a rule change in month 6.
3. **Daily collector with 50 members:** collections offline all day, synced in the evening, verified next morning; two hand-overs; collector balance = 0 at month end.
4. **Loan with 2 guarantors** (Phase 4): one guarantor declines, then another accepts; repayments, one late.
5. **One person with 5 books:** records in each, one record moved, one corrected; totals per book and overall.
6. **Bank receipt upload:** reading, a field marked "Please check", fixed and saved; the same receipt uploaded again gives a warning.
7. **Recipient acknowledgement:** "received" by link; "different amount" while signed in; an expired link; a revoked link.
8. **Treasurer submission:** a treasurer sends a My Books record to the group, it is verified by another officer, and the link shows in both places.

## 5.2 Security review

### Threats and controls

| Threat | Control |
|---|---|
| Reading another person's book or group by changing an id | SpaceGuard membership check on every request; same 404 for "not found" and "not a member"; RLS on space tables; isolation matrix |
| A collector marking their own money as received | Reporter ≠ verifier, in code and in a database `CHECK` |
| An officer paying themselves | Requester ≠ approver; two approvers if the group chooses; evidence required to mark paid |
| Changing history to hide money | Immutable rows by trigger; corrections by reversal; audit with `space_id` |
| Stolen or guessed links | 32-byte random tokens, stored hashed; expiry; revoke; rate limits per token and IP; statement links read-only |
| Phishing using Bukzora's link pages | Fixed page layout; no password, code or payment requests ever; Report this link; links show the sender's name as typed, labelled "Sent by" |
| Forged or edited receipt images | Wording: "uploaded by you", never "proof"; originals kept with a hash; the recipient's acknowledgement is the stronger evidence |
| Prompt injection in a receipt | Model output treated as untrusted data and validated; no tool use; nothing from the model is shown as Bukzora's words |
| Malicious files | Content type from bytes; size cap; PDFs and images never rendered by the server beyond the model call; files served with `Content-Disposition` and a strict content security policy |
| Shared shop phones | Staff PIN sessions refused on spaces; space answers purged on sign-out |
| Abuse of free AI reads | Daily limits per person; metering on the Costs page |
| Staff snooping | Admin sees names, plans and usage only; records only through an owner-consented support view, logged |

### Privacy and data protection

- **What is collected:** personal financial records, contacts (counterparties and members), phone numbers, and device evidence.
- **Collect little:**
  - next of kin and ID documents only if the group turns them on;
  - GPS only with consent;
  - IP addresses shown masked.
- **Notice:** the confirmation page explains what is recorded before the person answers. A short privacy notice update covers My Books and Cooperatives.
- **Retention schedule** (to be confirmed by the lawyer):
  - records and evidence for as long as the book or group exists;
  - device evidence for 6 years after the record, matching the usual time limit for money claims, then deleted;
  - closed groups readable by their officers for 6 years.
- **Rights:**
  - people can download their data and delete their account;
  - a member's history in a group stays as the group's record, with their name kept, because others' money depends on it. This is explained at joining.
- **Data processing:** receipts sent to Vertex AI are processed under Google's terms, in the same region set-up as today's AI capture. Nothing is used for training.

## 5.3 Regulatory review

**Not legal advice.** These are the points the lawyer should check before launch, and before Phase 4.

| Area | Position in this plan | For the lawyer |
|---|---|---|
| Electronic evidence | Records, acknowledgements and their device evidence are kept unchanged with hashes and times, so a computer-produced record can be supported (Evidence Act 2011, s.84, and electronic signatures under s.93) | Is the acknowledgement wording and the typed name enough as an electronic signature for a simple acknowledgement? What certificate format should the printable acknowledgement carry for s.84? |
| E-signatures generally | Cybercrimes Act 2015 s.17 recognises electronic signatures, with exceptions (wills, land, court documents) | Confirm none of our flows fall into the exceptions |
| Payments and deposits (CBN) | Bukzora never holds, moves or collects money; no wallet; groups use their own accounts | Confirm recordkeeping for groups needs no CBN licence; check wording so nothing suggests Bukzora takes deposits |
| Cooperatives law | Groups record their own rules; registered cooperatives can add their number. Bukzora doesn't register groups or certify compliance | Any duties when we host records for registered societies (state cooperative laws, Nigerian Cooperative Societies Act)? |
| Lending (Phase 4) | The group lends from its own money; Bukzora never lends | Does the FCCPC Digital, Electronic, Online or Non-Traditional Consumer Lending Regulations 2025 apply to software that records group loans? Guarantor wording |
| Data protection | NDPA 2023 duties: lawful basis, notice, security, retention, rights | Does Bukzora now count as a data controller "of major importance" needing NDPC registration? Is consent right for GPS and device evidence, or legitimate interest? |
| Consumer protection | Plain prices; annual group plans with terms; no hidden charges | Group plan terms and refund rules |

**Wording rules:**
- Never: "verified payment", "proof of payment", "guaranteed", "bank", "deposit", "wallet", "savings account", "interest" (for groups that don't charge it).
- Instead: "acknowledged by the recipient", "receipt uploaded by you", "recorded", "the group's money", "loan from <group name>".
- No certifications are claimed.

## 5.4 Operations

- **Backups:**
  - Cloud SQL backups already cover the new tables;
  - the evidence bucket uses object versioning with a 30-day recovery window for deleted files.
- **Monitoring:** error rates per new route on the existing error page; extraction accuracy and cost per day on the Costs page; link reports in the support inbox.
- **Turning things off:** the pilot switch per person. A global kill switch per product turns new records off and keeps everything readable.
