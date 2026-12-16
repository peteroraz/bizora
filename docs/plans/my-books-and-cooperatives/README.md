# Bukzora My Books and Bukzora Cooperatives: working plan

Status: **proposal for the owner's review (15 Dec 2026).** No application code or migration is written until the owner approves this plan.

The two new modules live inside the existing Bukzora app:
- **Bukzora My Books:** personal digital books, receipts read by AI, and payment confirmations from recipients.
- **Bukzora Cooperatives:** ajo, esusu, adashe, thrift and cooperative groups, with contributions, payouts, withdrawals, and later loans with guarantors.

Bukzora Business and Bukzora Online keep working unchanged.

## Documents

| # | Document | Covers (owner's brief, Part 8) |
|---|---|---|
| 1 | [Product requirements and functional specification](01-product-spec.md) | What each portal does, for whom, screen by screen (D) |
| 2 | [Architecture and integration design](02-architecture.md) | Current state assessment (A), proposed architecture (B) |
| 3 | [Database and API design](03-database-and-api.md) | Entities, relationships, endpoints (C) |
| 4 | [Phased roadmap](04-roadmap.md) | Tasks, dependencies, sizes, acceptance criteria, parallel work, delivery controls (E, G) |
| 5 | [Testing, security and regulatory readiness](05-testing-security-regulatory.md) | Test strategy and Nigerian scenarios (F), security, privacy, regulation |
| 6 | [Recommended MVP and pilot](06-mvp-and-pilot.md) | What to pilot first, with whom, and when it is ready |

## Owner decisions this plan is built on

1. **Sign-in:** email with a password, or Google. **No phone codes for now** (no SMS or WhatsApp provider). Phone codes can be added later as a stronger option without redesign.
2. **My Books is free for now.** The Admin portal gets My Books plans, so the owner can later charge for features. Each plan sets limits:
   - number of books;
   - records per day, overall and per book;
   - receipt scans per day;
   - voice records per day;
   - confirmation links per month.
3. **Cooperatives:**
   - free for members;
   - paid by the group, at an **annual price the owner sets per plan in the Admin portal**.
4. **Build order:**
   - a shared foundation;
   - My Books;
   - Cooperatives savings and contributions;
   - loans and guarantors.
5. **The business pilot continues in parallel.** The Admin portal's Pilot measures page now has a **Call today** list (#134).
6. **Confirmation links record the answering device:**
   - the time, network address and rough area;
   - device type and browser, language and time zone;
   - a fingerprint of exactly what was shown;
   - an optional GPS location, if the person agrees.

   No hidden fingerprinting.

## Principles (owner's brief, Part 9)

- **One account, many purposes.**
- **Separate money:** a personal book, a group and a business never post into each other's records.
- **Record first, automate later.** Everything works without a payment provider.
- **Evidence matters.** Receipts, approvals and acknowledgements are kept; corrections are new entries, never edits.
- **Plain words.** Money In, Money Out, Record Contribution.
- **Phones first**, including cheap Android phones and weak networks.
- **Reuse before building.** See the reuse table in document 2.
- **Bukzora never holds anyone's money, and never lends.** It is software for people and groups who do.
