# 3. Database design and API

This is a design, not a migration. Each table arrives in a versioned migration in the task that needs it (document 4).

## Conventions for every new table

- **Ids:** `uuid` primary keys (UUIDv7). Anything that can be created offline is given its id on the device.
- **Scope:** every space-owned row has `space_id uuid not null`, with an index that starts with it. RLS policy: `space_id = current_setting('app.space_id')::uuid` (section 2.2).
- **Money:** `bigint` minor units plus `currency char(3)`. Totals are never stored as editable numbers; where a stored total helps speed, it is a cache rebuilt from records and checked by a test.
- **Time:** `timestamptz` for events. `date` for business dates such as a round's due date, in the space's time zone.
- **Who:** `created_by_user_id` on everything people create; `created_at` default `now()`.
- **Immutable records:** entries, collections, payouts, withdrawals, journal lines, confirmation answers and approvals refuse `UPDATE` and `DELETE` by trigger, except named status columns that move forward only. A correction is a new row that points at the old one.
- **Status changes** are checked in the service and by a `CHECK` constraint on allowed values. Allowed transitions are listed below.

## 3.1 Accounts and spaces (Phase 1)

| Table | Key columns | Notes |
|---|---|---|
| `users` (existing) | + `signup_intent varchar(16) null` | `business`, `my_books` or `groups`; for onboarding only |
| `sessions` (existing) | No column change: `tenant_id` and `membership_id` are already nullable (used by `preauth`). The existing `preauth` session is the account session (ADR-106) | Business sessions unchanged; `TenantGuard` still requires an `access` session |
| `spaces` | `id`, `kind` (`book`\|`group`), `name`, `currency`, `time_zone`, `status` (`active`\|`archived`\|`closed`), `owner_user_id`, `created_at` | One row per book or group |
| `space_members` | `id`, `space_id`, `user_id`, `role`, `status` (`invited`\|`active`\|`removed`), `invited_by_user_id`, `joined_at`, `removed_at` | Unique (`space_id`, `user_id`). Roles per kind are in `packages/contracts` |
| `space_invites` | `id`, `space_id`, `role`, `email` null, `token_hash`, `expires_at`, `accepted_by_user_id`, `revoked_at` | Accepting requires sign-in; one use |
| `user_features` | `user_id`, `feature`, `enabled`, `reason`, `changed_by_staff_id`, `changed_at` | Pilot switch; primary key (`user_id`, `feature`) |

## 3.2 Plans per product (Phase 1)

| Table | Change |
|---|---|
| `plans` | + `product varchar(16) not null default 'business'` (`business`\|`my_books`\|`cooperatives`). Limits keys are documented per product |
| `plan_prices` | Unchanged; Cooperatives plans use `months = 12` |
| `user_plans` | **New:** `user_id`, `plan_code`, `limit_overrides`, `changed_by_staff_id` (My Books plan per person; default plan if no row) |
| `subscriptions`, `plan_requests`, `plan_offers`, `billing_payments` | + `subscriber_type` (`tenant`\|`group`) and `space_id` null; `tenant_id` becomes nullable with a `CHECK` that exactly one of the two is set |
| `space_usage_daily` | **New:** `space_id`, `user_id`, `day`, `counter`, `count`. Counters: `records`, `receipt_scans`, `voice_records`, `confirmation_links`, `statement_links`. Unique (`space_id`, `user_id`, `day`, `counter`) |

**Limits keys:**
- **My Books:**
  - `books`;
  - `records_per_day`, `records_per_book_per_day`;
  - `receipt_scans_per_day`, `voice_records_per_day`;
  - `confirmation_links_per_month`;
  - `people_per_shared_book`;
  - `storage_mb`.
- **Cooperatives:**
  - `members`, `collectors`;
  - `receipt_scans_per_day`;
  - `statement_links_per_month`;
  - `storage_mb`.

## 3.3 Evidence and reading (Phase 1)

| Table | Key columns | Notes |
|---|---|---|
| `evidence_files` | `id`, `space_id`, `sha256 char(64)`, `content_type`, `bytes`, `original_name`, `object_name`, `uploaded_by_user_id`, `created_at`, `deleted_at` | Unique (`space_id`, `sha256`). The file itself is in the bucket. Content type is checked from the bytes |
| `evidence_links` | `evidence_id`, `space_id`, `entity_type`, `entity_id`, `created_at` | One file can back several records; a repeat use triggers the duplicate warning |
| `evidence_extractions` | `id`, `space_id`, `evidence_id`, `target` (`transfer_receipt`\|`money_record_voice`), `model`, `fields jsonb`, `input_tokens`, `output_tokens`, `accepted_fields jsonb` null, `created_by_user_id`, `created_at` | `fields` = `{ amount: { value, confidence }, … }`. `accepted_fields` is what the person saved, for accuracy measures |

## 3.4 Confirmations (Phase 1)

| Table | Key columns | Notes |
|---|---|---|
| `confirmation_requests` | `id`, `space_id`, `entity_type`, `entity_id`, `token_hash char(64)` unique, `snapshot jsonb`, `snapshot_sha256`, `recipient_label`, `show_evidence bool`, `status` (`pending`\|`answered`\|`expired`\|`revoked`\|`frozen`), `expires_at`, `created_by_user_id`, `revoked_at`, `created_at` | Transitions: `pending` → each of the others; `frozen` comes only from **Report this link** or staff |
| `confirmation_answers` | `id`, `request_id` **unique**, `answer` (`received`\|`not_received`\|`different_amount`\|`other`), `amount_minor` null, `note`, `typed_name`, `snapshot_sha256`, `signed_in_user_id` null, `evidence_level` (`link`\|`signed_in`), `answered_at` | Immutable |
| `confirmation_devices` | `answer_id`, `ip inet`, `ip_area`, `user_agent`, `client_hints jsonb`, `language`, `time_zone`, `screen`, `seen_before_id`, `gps_lat`, `gps_lng`, `gps_accuracy_m` | Stored separately so it can be deleted on its own retention schedule (document 5) |
| `link_reports` | `id`, `link_kind`, `link_id`, `reason`, `ip`, `created_at`, `handled_by_staff_id` | Report this link |

## 3.5 My Books (Phase 2)

| Table | Key columns | Notes |
|---|---|---|
| `books` | `space_id` (primary key), `book_type`, `total_meaning` (`recorded`\|`holding`\|`owed`), `description` | One per `spaces` row of kind `book` |
| `book_categories` | `id`, `space_id`, `name`, `direction` (`in`\|`out`\|`both`), `archived` | Defaults made from the book type |
| `book_people` | `id`, `space_id`, `name`, `phone` null, `note` | Counterparties; unique-ish by (`space_id`, lower(`name`)) with a warning, not a constraint |
| `book_entries` | `id` (made on the device), `space_id`, `kind` (`in`\|`out`\|`lend`\|`borrow`\|`repay_in`\|`repay_out`), `amount_minor`, `currency`, `occurred_at`, `person_id` null, `category_id` null, `note`, `reference`, `settles_entry_id` null, `due_on` null, `reverses_entry_id` null, `moved_to_entry_id` null, `moved_from_entry_id` null, `source` (`typed`\|`receipt`\|`voice`\|`group_copy`), `created_by_user_id`, `created_at` | Immutable. A reversal has `reverses_entry_id` and the same amount; totals exclude both the reversed entry and its reversal. `currency` must equal the book's |
| `book_entry_links` | `book_entry_id`, `space_id`, `linked_kind` (`coop_collection`), `linked_space_id`, `linked_id`, `status` (`sent`\|`verified`\|`rejected`) | My Books ↔ group link; unique (`book_entry_id`, `linked_kind`) |

**Totals (derived):**
- `in` minus `out` over entries that are not reversed.
- "Owed" over `lend` and `borrow` entries less the repayments that settle them.

## 3.6 Cooperatives (Phase 3)

### Group setup

| Table | Key columns | Notes |
|---|---|---|
| `coop_groups` | `space_id` (primary key), `kind` (`rotating`\|`savings`), `label` (ajo, esusu, adashe, alajo, thrift, cooperative, welfare, other), `description`, `state`, `area`, `contact_name`, `contact_phone`, `registration_no`, `show_member_names bool` | |
| `coop_rule_versions` | `id`, `space_id`, `version`, `effective_from date`, `rules jsonb`, `created_by_user_id`, `created_at` | Immutable. Validated by a zod schema in contracts: frequency, amount, payout rule, pot, fees, penalty and grace, withdrawal rules, approvals needed, other rules text |
| `coop_members` | `id` (made on the device when added offline), `space_id`, `member_no`, `name`, `phone`, `user_id` null, `status` (`active`\|`on_hold`\|`left`), `joined_on`, `left_on`, `contribution_minor` null (own amount), `payout_position` null | Unique (`space_id`, `member_no`). `user_id` is set when they link their account |
| `coop_member_private` | `member_id`, `space_id`, `next_of_kin jsonb`, `id_document_evidence_id` null | Only if the group turns it on; readable by owner and treasurer only |
| `coop_member_links` | `id`, `space_id`, `member_id`, `kind` (`claim`\|`statement`), `token_hash`, `expires_at`, `revoked_at`, `last_opened_at`, `created_by_user_id` | Invite to link an account, and statement links |

### Rounds and what is owed

| Table | Key columns | Notes |
|---|---|---|
| `coop_rounds` | `id`, `space_id`, `number`, `due_on`, `rule_version_id`, `status` (`open`\|`closed`) | Made ahead by a scheduled job and on demand; unique (`space_id`, `number`) |
| `coop_obligations` | `id`, `space_id`, `round_id`, `member_id`, `amount_minor`, `kind` (`contribution`\|`penalty`\|`fee`), `waived_by` null, `reason` | One per member per round, plus charges. A waiver is a new row with a negative amount and an approval |

### Collections and hand-overs

| Table | Key columns | Notes |
|---|---|---|
| `coop_collections` | `id` (made on the device), `space_id`, `member_id`, `amount_minor`, `method` (`cash`\|`transfer`\|`pos`), `received_on`, `reference`, `held_by` (`collector`\|`treasurer`\|`bank`), `holder_member_id` null, `reported_by_user_id`, `reported_at`, `status` (`reported`\|`verified`\|`rejected`\|`reversed`), `verified_by_user_id`, `verified_at`, `reject_reason`, `reverses_collection_id` null | Transitions: `reported` → `verified`\|`rejected`; `verified` → `reversed` (via a new reversing row). `CHECK verified_by_user_id <> reported_by_user_id` |
| `coop_allocations` | `id`, `space_id`, `collection_id`, `obligation_id` null, `amount_minor`, `kind` (`round`\|`advance`) | Made at verification. Default: oldest unpaid first. Sum equals the collection |
| `coop_handovers` | `id` (made on the device), `space_id`, `from_member_id` (collector), `to` (`treasurer`\|`bank`), `to_member_id` null, `amount_minor`, `on_date`, `reference`, `status` (`reported`\|`confirmed`\|`rejected`), `reported_by_user_id`, `confirmed_by_user_id` | Confirmed by someone other than the reporter |

### Group ledger

| Table | Key columns | Notes |
|---|---|---|
| `coop_accounts` | `id`, `space_id`, `code`, `name`, `type` (`asset`\|`liability`\|`income`\|`expense`), `member_id` null | Per group: bank, treasurer cash, one per collector, member savings (one per member, savings groups), pot payable (rotating), fees, penalties |
| `coop_journal_entries` | `id`, `space_id`, `posted_at`, `source_type`, `source_id`, `memo`, `reverses_entry_id` null, `created_by_user_id` | Immutable; unique (`source_type`, `source_id`, `reverses_entry_id`) so a source posts once |
| `coop_journal_lines` | `id`, `entry_id`, `space_id`, `account_id`, `amount_minor` (+ debit / − credit) | Deferred constraint trigger: lines of each entry sum to 0 |

**What posts:**

| Event | Debit | Credit |
|---|---|---|
| Verified collection | Holder (collector, treasurer or bank) | Member savings (savings group) or pot payable (rotating) |
| Confirmed hand-over | Treasurer or bank | Collector |
| Paid payout | Pot payable | Treasurer or bank |
| Settled withdrawal | Member savings | Treasurer or bank |
| Fee or penalty charged | Member savings | Fees or penalties income |

### Payouts, withdrawals and approvals

| Table | Key columns | Notes |
|---|---|---|
| `coop_payouts` | `id`, `space_id`, `round_id`, `member_id`, `amount_minor`, `status` (`scheduled`\|`approved`\|`paid`\|`cancelled`), `approved_at`, `paid_at`, `method`, `reference`, `paid_by_user_id`, `shortfall_minor`, `note` | `paid` requires an evidence link. Order changes are recorded in `coop_payout_order_changes` |
| `coop_withdrawals` | `id`, `space_id`, `member_id`, `kind` (`part`\|`full`\|`exit`), `amount_requested_minor`, `entitlement_minor`, `entitlement_workings jsonb`, `status` (`requested`\|`under_review`\|`approved`\|`rejected`\|`paid`\|`settled`), `requested_by_user_id`, timestamps for each step | Entitlement is worked out by the server, not taken from the client |
| `coop_approvals` | `id`, `space_id`, `subject_type` (`payout`\|`withdrawal`\|`correction`\|`member_removal`\|`waiver`\|`rule_change`), `subject_id`, `requested_by_user_id`, `needed int`, `status` (`pending`\|`approved`\|`rejected`) | |
| `coop_approval_votes` | `approval_id`, `user_id`, `decision`, `reason`, `at` | Unique (`approval_id`, `user_id`); a vote by the requester is refused |
| `coop_disputes` | `id`, `space_id`, `subject_type`, `subject_id`, `raised_by_user_id`, `note`, `status` (`open`\|`resolved`), `outcome`, `resolved_by_user_id` | |

### Loans (Phase 4, outline only)

- **Tables:** `coop_loans`, `coop_loan_schedule`, `coop_guarantees` (with `confirmation_devices`-style evidence and `signed_in_user_id not null`), `coop_loan_repayments` (the same reported → verified flow as collections).
- **Ledger:** a "loans receivable" account per member.
- These tables are designed in detail after the lawyer review.

## 3.7 Shared tables that change

| Table | Change |
|---|---|
| `notifications` | `tenant_id` and `membership_id` become nullable; + `user_id`, `space_id`; `CHECK` that either (tenant and membership) or (user) is set |
| `push_subscriptions` | + `user_id` for account-level alerts (business rows unchanged) |
| `audit_events` | + `space_id` |
| `idempotency_keys` | Scope gains `space_id` |
| Cost metering (ADR-093) | + `space_id` on AI usage rows |

## 3.8 Indexing and size

- **Indexes:**
  - lists: (`space_id`, `occurred_at` desc) on `book_entries`; (`space_id`, `status`, `reported_at`) on `coop_collections`; (`space_id`, `member_id`) on collections, obligations and allocations;
  - links: `token_hash` unique on all link tables.
- **Expected size in the first year:** under 5 million rows in total across the new tables. Postgres handles that easily on the current Cloud SQL tier; nothing is partitioned.

## 3.9 API

- **Prefixes:** `/api/v1` for apps, `/api/v1/public` for links, `/api/admin/v1` for staff.
- **Format:** JSON `{ data }`.
- **Writes** take `Idempotency-Key`. Ids are made on the client where marked **(offline)**.
- **Permissions** are given in brackets.

### Account

| Method and path | Does |
|---|---|
| `POST /auth/register` | Gains `intent`; `organizationName` required only when `intent = business` |
| `POST /auth/organization` (existing) | Unchanged: a person without a business adds one later |
| `GET /auth/account` | The account, with its businesses (ADR-106) |
| `GET /spaces` | The person's books and groups, each with role (ADR-107); with the businesses above, the switcher |
| `POST /auth/select-context` (existing) | Unchanged business switch; switching to a book or group needs no new session |
| `GET /me/plans` | My Books plan, limits and usage today |

### Spaces (shared)

| Method and path | Does |
|---|---|
| `GET /spaces/:id/members` | List members (`space.members.read`) |
| `POST /spaces/:id/invites` | Invite by email or link (`space.members.manage`) |
| `POST /space-invites/peek`, `POST /space-invites/accept` | See what an invite is for; accept it signed in. The token goes in the body, not the URL (ADR-107) |
| `POST /spaces/:id/invites/:inviteId/revoke` | Cancel an invite (`space.members.manage`) |
| `PATCH /spaces/:id/members/:memberId`, `POST /spaces/:id/members/:memberId/remove` | Change role, or remove (`space.members.manage`; a space always keeps an owner) |
| `POST /spaces/:id/evidence` | Upload a file (`book.record` or `coop.collect`); returns id and a duplicate warning |
| `GET /spaces/:id/evidence/:evidenceId` | Stream the file (any member who can see the record) |
| `POST /spaces/:id/evidence/:evidenceId/read` | Read a receipt (counts a scan) |
| `POST /spaces/:id/voice` | Turn speech into a form (counts a voice record; audio not kept) |

### My Books

| Method and path | Does |
|---|---|
| `POST /books`, `GET /books`, `PATCH /books/:id`, `POST /books/:id/archive`, `DELETE /books/:id` (only if empty) | Books |
| `GET/POST /books/:id/categories`, `GET/POST /books/:id/people` | Lists |
| `POST /books/:id/entries` **(offline)** | Add a record (`book.record`) |
| `GET /books/:id/entries?cursor&from&to&q&kind&person&category` | List and search |
| `POST /books/:id/entries/:entryId/correct` **(offline)** | Reversal plus new entry (`book.correct`) |
| `POST /books/:id/entries/:entryId/move` | Move to another book where the person can record (`book.correct` in both) |
| `POST /books/:id/entries/:entryId/send-to-group` | Becomes a reported collection in a group where the person is collector or treasurer |
| `POST /books/:id/entries/:entryId/confirmations` | Make a confirmation link (`book.record`; counts a link) |
| `POST /books/:id/confirmations/:requestId/revoke` | Cancel a link |
| `GET /books/:id/confirmations/:requestId/acknowledgement` | Printable acknowledgement |
| `GET /books/:id/reports/{summary,owed,people,categories}` | Reports |
| `GET /books/:id/export.csv`, `GET /books/:id/evidence.zip` | Downloads (`book.export`) |

### Cooperatives

| Method and path | Does |
|---|---|
| `POST /groups`, `GET /groups`, `PATCH /groups/:id` | Groups (owner) |
| `GET /groups/:id/rules`, `POST /groups/:id/rules` | Rule versions (owner; may need approval) |
| `GET/POST /groups/:id/members` **(offline add)**, `POST /groups/:id/members/import` | Members (`coop.members.manage`) |
| `POST /groups/:id/members/:memberId/links` | Claim invite or statement link (`coop.members.manage`) |
| `GET /groups/:id/rounds`, `GET /groups/:id/rounds/:roundId` | Rounds and who has paid |
| `POST /groups/:id/collections` **(offline)** | Record a contribution (`coop.collect`) |
| `GET /groups/:id/collections?status=reported` | To verify (`coop.verify`) |
| `POST /groups/:id/collections/:cid/verify`, `…/reject`, `…/reverse` | (`coop.verify`; reverse may need approval) |
| `POST /groups/:id/handovers` **(offline)**, `POST /groups/:id/handovers/:hid/confirm` | Hand-overs |
| `GET /groups/:id/payouts`, `POST /groups/:id/payouts/:pid/approve`, `…/pay` | Payouts (`coop.payout.approve`, `coop.payout.record`) |
| `POST /groups/:id/withdrawals`, `GET …`, `POST …/:wid/{review,approve,reject,pay,settle}` | Withdrawals |
| `GET /groups/:id/approvals`, `POST /groups/:id/approvals/:aid/vote` | Approvals |
| `POST /groups/:id/disputes`, `POST /groups/:id/disputes/:did/resolve` | Disputes |
| `GET /groups/:id/reports/{collections,members,cash,collectors,payouts,withdrawals,arrears,audit}` | Reports (`coop.reports`) |
| `GET /groups/:id/reports/:name.csv` | CSV downloads |
| `GET /me/groups`, `GET /me/groups/:id/statement` | A signed-in member's own view |
| `POST /me/groups/:id/collections/:cid/keep-in-book` | Copy to their own book |

### Public links (no session; rate-limited)

| Method and path | Does |
|---|---|
| `GET /public/confirm/:token` | Snapshot to show, status, nonce |
| `POST /public/confirm/:token` | Answer, with device evidence and optional GPS; one answer only |
| `POST /public/links/:kind/:token/report` | Report this link |
| `GET /public/statement/:token` | Member statement (read only) |
| `GET /public/group-invite/:token` | Claim page; claiming requires sign-in |

### Sync (offline)

Operation types are added to `SYNC_OPERATION_TYPES`, each with a `spaceId` that the server re-checks against the person's membership:
- `book.entry.create`, `book.entry.correct`;
- `coop.member.create`;
- `coop.collection.report`;
- `coop.handover.report`.

### Admin

| Method and path | Does |
|---|---|
| `GET/POST/PATCH /plans` | Gains `product`; price editor shows "per year" for Cooperatives |
| `GET/PUT /users/:id/features` | Pilot switch (two-person approval not needed; logged) |
| `GET/PUT /users/:id/plan` | My Books plan per person |
| `GET /spaces?q` | Find a book or group by name, owner email or phone: **name, owner, plan, usage and errors only** |
| Upgrade flow routes | Accept `subscriberType = group` |
| `GET /pilot/measures` | Gains My Books and Cooperatives sections |

## 3.10 Errors (added to the existing codes)

| Code | HTTP | When |
|---|---|---|
| `SPACE_NOT_FOUND` | 404 | No space, or not a member (the same answer, so ids can't be probed) |
| `SPACE_FORBIDDEN` | 403 | Member without the permission |
| `SEPARATION_OF_DUTIES` | 409 | Verifier equals reporter, or approver equals requester |
| `LINK_EXPIRED`, `LINK_REVOKED`, `LINK_ANSWERED` | 410 | Confirmation and statement links |
| `DUPLICATE_EVIDENCE` | 200 with `warning` | Same file already in the space |
| `PLAN_LIMIT` | 402 (existing) | With `limit`, `used` and `resetsAt` |
| `CURRENCY_MISMATCH` | 422 | An entry or collection in another currency than its space |
