# 1. Product requirements and functional specification

What My Books and Cooperatives do, for whom, and how people use them. The technical design is in documents 2 and 3. Task order is in document 4.

## 1.1 Who uses what

| Person | Example | Uses |
|---|---|---|
| Trader who owns a shop | Ada, fabric seller in Balogun | Business, My Books, Cooperatives (member of her market ajo) |
| Individual, no business | Emeka, civil servant | My Books only |
| Group organiser or treasurer | Mama Nkechi, runs a 20-member weekly adashe | Cooperatives (owner, treasurer), My Books |
| Daily collector (alajo) | Musa, collects daily from 50 traders | Cooperatives (collector) |
| Group member with an account | Tunde | Cooperatives: **My groups** |
| Group member without an account or email | Iya Basira | Opens her **statement link** on WhatsApp; no sign-in |
| Payment recipient | Emeka's carpenter | Opens a **confirmation link**; no account needed |
| Bukzora staff | Support, Finance | Admin portal: plans, prices, switches, support |

## 1.2 One account, separate spaces

- **Signing up:** a new person can sign up **without creating a business**. Sign-up asks for name, email and password, or uses Google. It then asks what they want to do first:
  - *keep my own records* (My Books);
  - *run or join a group* (Cooperatives);
  - *run my shop* (the existing business set-up).
- **Switching:** every signed-in person has a switcher at the top: **My shop · My groups · My books**.
  - It shows only what they use, plus "Add" for the others.
  - Switching between a shop, a group and a book never signs anyone out.
- **Separate records:** each book and each group is a separate **space** with its own people, roles and records. Nothing from one space appears in another unless the person links it on purpose (section 1.6).
- **Existing users:** people who already have a business keep everything as it is, and gain the switcher.

## 1.3 Bukzora My Books

### Purpose

People record money that moves in their lives. They keep the evidence, and they can ask a recipient to confirm a payment. It is **recordkeeping, not a wallet**: Bukzora never moves money.

### Books

- **Creating a book:**
  - name, currency, an optional description, and a type;
  - types: Personal expenses, Family contributions, Church or mosque giving, School fees, Building project, Community project, Money sent to others, Money collected for others, Personal loans, Household budget, Travel, Association dues, or Other.
- **What the type sets:** the starting categories, and what the book's total means.
  - **"Money you recorded":** the default. It is the sum of records, not a bank balance.
  - **"Money you are holding for others":** for collection books. Money in increases it; money handed over decreases it.
  - **"Owed to you / you owe":** for loan books.

  The screen always shows this meaning under the total, so a book never pretends to be a bank account.
- **Currency** is set when the book is made and never changes. Amounts are whole minor units (kobo for naira).
- **Archiving:** a book can be archived (hidden, kept) or deleted. Deleting is only allowed while it has no records; otherwise it can only be archived.

### Recording

| Action | Means | Fields |
|---|---|---|
| **Money In** | Money I received | Amount, date and time, from whom, category, note, reference, evidence |
| **Money Out** | Money I sent or paid | Amount, date and time, to whom, category, note, reference, evidence |
| **Expense** | Money Out with a spending category | As Money Out |
| **I lent / I borrowed** | Creates something owed, with an optional due date | Amount, person, due date |
| **Paid back** | Settles part or all of something owed | Amount, linked to what is owed |

- **People:** each book keeps its own list of **people** (counterparties), with name and optional phone. They are suggested as you type.
- **Correcting a record** never edits it. **"Correct this"** cancels the old record and adds a new one. Both stay visible in the history as "Corrected on 3 Jan: was ₦7,500".
- **"Move to another book"** cancels the record in the first book and adds it to the second, with a link both ways. It appears once in totals, never twice. Moving is allowed for the book's owner and editors.
- **Repeat protection:** each record is made with an ID on the phone, so a retry or a double tap never saves it twice. A receipt already attached elsewhere in the same book triggers a warning: "This receipt is already on a record from 12 Dec. Add anyway?"
- **Offline:** records and evidence photos save with no network and send later, as sales do now. Receipt reading needs a network; until then, the receipt waits on the phone, marked "to be read".

### Upload Receipt (receipt reading)

1. **Upload Receipt.** Pick a photo, screenshot or PDF. On Android with Bukzora installed, it can be shared from the bank app: Share › Bukzora.
2. Bukzora reads it and fills a form:
   - amount and currency;
   - date and time;
   - sender, recipient, and their banks;
   - masked account numbers;
   - reference and narration;
   - direction (in or out), when the receipt makes it clear.
3. **Fields Bukzora is not sure of are marked "Please check".** A field it cannot read is left **empty**, never guessed.
4. The person checks the fields, fixes them, picks the book, category and person, and saves.
5. **The original file is kept unchanged as evidence** and can be viewed or downloaded from the record.

- **Limits:** each scan counts towards the day's **receipt scans** limit (section 1.7). When the limit is reached, the person can still attach the receipt and type the details.
- **Wording:** the receipt is described as "Receipt uploaded by you". It is never described as a confirmed payment.

### Voice record

- The person taps the microphone and says, for example, "I paid Emeka twenty thousand naira for cement today".
- The same form opens, filled, with the same "Please check" marks. Each use counts towards **voice records** per day.
- The recording is not kept. This matches how Bukzora already treats voice (ADR-018).

### Request Confirmation (payment acknowledgement)

**Sender's side:**
1. The sender opens a Money Out record and taps **Request confirmation**.
2. They enter the recipient's name as they know it, and optionally a phone number to open WhatsApp.
3. Bukzora makes a **confirmation link**.
4. **Send on WhatsApp** opens WhatsApp with the link and a short message, as receipts do now. Copying the link works too.

**Recipient's side** (no account needed):
1. They open the link and see who says they sent what:
   - the sender's name;
   - the amount;
   - the date;
   - the last 4 characters of the reference;
   - the bank, if known.

   **No account numbers.** No receipt image, unless the sender ticked "show my receipt".
2. They answer with one of:
   - **I received it;**
   - **I did not receive it;**
   - **I received a different amount** (and say how much);
   - **Something else is wrong** (and describe it).
3. For "I received it" and "a different amount", they **type their name** and tick: *"I confirm this is true. I understand my answer, the time and my device details are recorded."*
4. They can optionally tap **Share my location**. The phone asks permission; saying no is fine.
5. They can optionally **sign in** with Google or a password, if they have an account. That makes the answer stronger.

**The answer and its evidence:**
- **One answer per link.** After answering, the link shows the answer and cannot be answered again. A change of mind goes through "Something else is wrong" on a new link.
- **What is recorded with the answer:**
  - the server time;
  - the network address and its rough area;
  - device type, browser, language and time zone;
  - a marker if the same browser answered before;
  - GPS, if allowed;
  - a fingerprint of exactly what was shown.

  Nothing is collected secretly. The page says plainly what is recorded.
- **The sender:**
  - gets an alert and sees the answer on the record;
  - can **download the acknowledgement** as a printable page, with all of the above and the network address partly hidden.
- **Evidence levels.** The acknowledgement always states its level:
  - *"Answered by link"*;
  - *"Answered while signed in as <name>"*;
  - later, *"Answered with a code sent to their phone"*, when phone codes are added.
- **Wording everywhere:** "**Acknowledged by the recipient**". Never "verified" or "proof of payment".

**Link rules:**
- A link expires after 7 days by default; the sender can choose 1–30 days.
- The sender can **cancel** a link at any time.
- Links count towards **confirmation links** per month.

### Shared books (step 2b, after the first My Books release)

- **Roles:**
  - Owner: everything, including sharing and deleting;
  - Editor: record, correct, move;
  - Contributor: add records, and correct only their own on the same day;
  - Viewer: read;
  - Auditor: read and download everything, including history.
- **Inviting:** by email to an account, or by an invite link that requires sign-in.
- **History:** every record shows who added it. The full history, including corrections, is always kept.

### My Books reports

- **Totals:** money in, money out, expenses by category, by month and by person.
- **What is owed:** money owed to me and by me, overdue first.
- **Pending confirmations,** with the answers received.
- **Search** by amount, person, reference, note or date.
- **Downloads:**
  - a **CSV file** of a book's records;
  - a **printable statement** (saved as PDF from the phone);
  - a **ZIP file** of a book's receipts.

### Later (not in the first release)

Budgets, repeating records, reminders, and AI insights.

## 1.4 Bukzora Cooperatives

### Purpose

Groups run their contributions with clear records:
- who paid, who owes, and who collects when;
- money is **reported** by collectors and **verified** by the treasurer;
- withdrawals and payouts need approval and evidence.

**The group's money stays in the group's own accounts or with its collector.** Bukzora only keeps the records.

### Two kinds of group

| Kind | How the money works | Examples |
|---|---|---|
| **Rotating** | Everyone pays a fixed amount each round; each round one or more members collect the pot, in an agreed order | Ajo, esusu, adashe, weekly market ajo |
| **Savings** | Members save into their own balance; money is withdrawn by the group's rules; later, loans from the pool | Thrift, daily collection, cooperative society, workplace or church thrift, welfare fund |

- **Rounds** can be daily, weekly, every 2 weeks, monthly, or custom dates. Daily, market, workplace and the other "types" in the brief are settings of these two kinds, with sensible defaults and names. For example, "Daily collection (alajo)" is a savings group with daily rounds, a collector, and a monthly settlement.
- **Registered cooperatives** add a registration number, and later committee approvals and meetings. The financial records are the same.

### Group profile and rules

- **Profile:**
  - name and logo;
  - description;
  - location (state, area, market or workplace);
  - contact person;
  - registration number, if registered.
- **Rules** (plain fields, not legal text), with a free-text "other rules" box:
  - contribution amount and frequency;
  - start date;
  - payout order rule: fixed list, by lot, or chosen by the organiser;
  - pot per payout, and the admin fee if any;
  - what happens on a missed payment: penalty amount or none, and grace days;
  - withdrawal rules (savings groups): notice days, minimum balance, fee;
  - who must approve what (section "Approvals").
- **Rule changes are versioned.** A change applies from a date, and the old rules stay on record. Past rounds keep the rules they ran under.

### Members

- **Adding members:**
  - The organiser **adds members by name and phone**. No email or account is needed. Pasting a list of names and phones from WhatsApp works too.
  - Each member gets a **membership number**, a join date, a status (active, on hold, left), a role, and their contribution plan (default from the rules, or their own amount).
  - **Next of kin and documents** are optional, and only if the group turns them on. They are kept private to the owner and treasurer.
- **Linking an account:** a member can link their Bukzora account through an invite link. They then see the group under **My groups**. If they don't, they receive a **statement link** instead.
- **Many groups, one person:** a person can be a member of many groups. Each group sees only its own records about them.

### Roles and permissions

| Role | Can |
|---|---|
| **Owner / founder** | Everything, including roles, plan and payment, and closing the group |
| **Chairman** | Approve payouts, withdrawals and corrections; see everything |
| **Treasurer** | Verify collections, record payouts with evidence, record bank deposits, approve where the rules allow |
| **Secretary** | Members and profile; no money actions |
| **Collector** | Record collections from members, see members' due amounts; **cannot verify their own collections** |
| **Auditor** | Read and download everything; change nothing |
| **Member** | See their own records; ask for withdrawal or exit |

- **Enforcement:** permissions are checked by the server, never only on screen.
- **At least two officers (owner's decision, 16 Dec):** a group must have an owner plus a treasurer or chairman before it can record contributions. Set-up asks for the second officer and makes an invite link to send on WhatsApp; they sign in (password or Google) to accept, because checking money needs an account.
- **Two-person rule:** owners can add a second approver for payouts, withdrawals and corrections. The person who asked can never be the one who approves. The same applies to "reported by" and "verified by" on a collection.

### Record Contribution (collections)

1. The collector or treasurer taps **Record contribution**, picks the member (or scans their membership number), and enters:
   - amount;
   - method: cash, bank transfer or POS;
   - date;
   - reference;
   - evidence, optional (photo of a receipt or transfer).

   Recording works **with no network**, as sales do.
2. The collection is saved as **Reported**.
3. The treasurer, or anyone else with verify permission, opens **To verify**, checks it against the bank app or the cash counted, and taps **Verify** or **Reject** (with a reason).
4. **Only verified collections count** towards the member's paid amount and the group's money. Reported collections show separately as "waiting to be checked".

**How payments count:**
- **Part, advance and lump sums:** a payment covers the oldest unpaid rounds first, by default. A part-payment leaves a balance on that round. An advance covers future rounds. The treasurer can choose which rounds a payment covers.
- **Arrears:** missed rounds show as arrears. If the rules set a penalty, the treasurer adds it as a separate charge, never hidden in the contribution.
- **Corrections:** a reversal with a reason, which may need approval. The original stays on record.

**Five numbers, always shown separately** (group and member):

| Number | Meaning |
|---|---|
| Expected | What the rules say should have been paid so far |
| Reported | Recorded by collectors, not yet checked |
| Verified | Checked by the treasurer |
| Outstanding | Expected minus verified (arrears) |
| Available | Verified money not yet paid out or withdrawn, by where it is held (bank, collector, treasurer cash) |

**Collector hand-over (reconciliation):**
- A collector records "Handed ₦250,000 to the treasurer" or "Deposited at the bank", with evidence.
- The treasurer confirms receipt.
- The **collector balance** report shows what each collector should still be holding.

### Rotating savings: rounds and payouts

- **Payout order:** set from the rules. Members can swap places with the organiser's approval; the swap is recorded.
- **What each round shows:**
  - expected pot = members × amount;
  - verified so far;
  - who has paid and who hasn't;
  - whose turn it is, and the due date.
- **Paying out** the pot, in three separate steps:
  1. **Approved:** by the chairman or treasurer, per the rules;
  2. **Paid out:** amount, method, date, reference and **evidence** (transfer receipt);
  3. **Acknowledged by the member** (optional): a confirmation link, as in My Books.
- **A short round:** if a round has not collected the full pot, the screen shows the shortfall. The group decides: pay out what is there, wait, or cover it from another source. Whatever happens is recorded as it is; nothing is adjusted silently.
- **Disputes:** a member or officer marks a collection or payout "disputed", with a note. The dispute and its outcome stay on record. A correction, if any, is a reversal plus a new record.

### Savings groups: balances and withdrawals

- **Balance:** each member's balance is their verified contributions, minus withdrawals, fees and penalties.
- **Request withdrawal or exit:** the member (signed in) or an officer for them asks for a full or part withdrawal, or exit. Bukzora works out the **entitlement** from the rules:
  - the balance;
  - minus outstanding loans and penalties;
  - minus amounts held for guarantees (Phase 4);
  - with the notice period and minimum balance applied.

  It shows how the figure was reached.
- **Statuses:** requested → under review → approved or rejected → paid out (with evidence) → settled.
- **Approval is never payment.** Nothing is paid automatically.
- **Exit:** the member's status becomes "left" after settlement. Their history stays.

### Member's own view (My groups and statement links)

A member sees, for each group:
- their status;
- what they have paid, and what is still waiting to be checked;
- what they owe;
- their next due date;
- their balance (savings) or their payout turn and date (rotating);
- their requests and their status;
- a downloadable statement.

**They never see other members' amounts.** Unless the group turns it on, they don't see other members' names either. If on, they see names and payout order only.

**Statement links:**
- Members without accounts get a **statement link**. The treasurer sends it on WhatsApp from the member's page.
- It shows the same view, read-only, with no sign-in.
- It expires after 30 days, and the treasurer can send a new one or cancel it.
- It never allows any action.

### Approvals

A single approvals list for officers: payouts, withdrawals, corrections and member removals. Each item shows:
- who asked and when;
- what changes;
- the evidence.

Approving or rejecting needs a reason when rejecting. The group's rules set how many approvers each kind needs (1 or 2).

### Cooperative reports

- **Collections:** by day, week and month, by collector, by method.
- **Per member:** contributions and outstanding amounts; member balances.
- **Group cash position:** by where it is held.
- **Collector hand-overs:** collector balances.
- **Payouts:** scheduled, done and short.
- **Withdrawals:** requests and their outcomes.
- **Arrears:** the list sorted by amount, with phone numbers to call.
- **Statements:** a statement for each member.
- **Audit trail:** who did what, when.

Every report downloads as **CSV (opens in Excel)** and as a **printable page (PDF)**.

### Phase 4: loans and guarantors

**Loans:**
- **Application:** a member applies, with amount, purpose and term.
- **Eligibility,** from the rules:
  - membership age;
  - savings multiple (e.g. up to 2 × savings);
  - no current arrears;
  - limits.
- **Charges:** interest-free, or a flat charge or rate the group sets. Shown in naira and as a total before anyone agrees.
- **Approval,** then **disbursement** as a separate step with evidence. Approved is never disbursed.
- **Repayments:** a repayment schedule; repayments reported and verified like contributions; overdue and penalties.
- **Restructuring:** a new schedule, with the old one kept on record.
- **Closing,** with a statement.

**Guarantors:**
1. The borrower picks guarantors from the group.
2. Each guarantor gets an alert and must **sign in** to answer.
3. They see the amount, the term, the borrower's schedule, and exactly what they may have to pay.
4. They accept or decline, with the same device evidence as a confirmation, and their account.
5. The loan cannot be approved until the required guarantees are accepted.
6. Guarantors see their active guarantees, and are told if the loan becomes overdue.

**Lending:**
- The lender is **always the group**, from the group's money.
- Bukzora shows "Loan from <group name>" everywhere and never lends.
- A lawyer reviews this phase before it is built (document 5).

## 1.5 Plans and payment

| | My Books | Cooperatives |
|---|---|---|
| Who pays | Nobody, for now | The group (its owner pays); members never pay Bukzora |
| Price | Free plan now; the owner can add paid plans later | **Annual price by number of members, set by the owner in the Admin portal.** Each plan is a member band (for example up to 20, 21–50, 51–100, over 100) with its yearly price |
| Limits on the plan | Books; records per day; records per book per day; receipt scans per day; voice records per day; confirmation links per month; people per shared book; storage | Members; collectors; receipt scans per day; statement links per month; storage |
| How it is paid | n/a now | The existing upgrade flow: offer, the group's terms, payment evidence, two-person approval by Bukzora staff |

Even while free, the My Books plan has limits on receipt scans and voice records, because each one costs Bukzora money. They start at **20 receipt scans and 20 voice records a day** (owner's decision, 16 Dec). The owner changes them in the Admin portal, with no code change.

**Group size and plan:**
- A group's plan is the smallest member band that fits its members.
- Adding a member past the band's limit asks the owner to move to the next band.
- Members already added are never removed.

- **Bundles:** later, the owner can choose to include a My Books plan or a small group with business plans.
- **A lapsed group plan:**
  - the group stays readable and downloadable;
  - new records and approvals stop after a 30-day grace period;
  - members' statement links keep working.

  Nobody loses their history.

## 1.6 Linking My Books and Cooperatives

**A treasurer sends a My Books record to their group:**
- On a Money In record in their book, the treasurer taps **Send to group** and picks the group and the member.
- The group receives it as a **Reported** collection, with the same evidence. It does not copy the money into the group.
- Once verified, both records show "Linked: verified as Ada's contribution for round 6".
- If it is rejected, the My Books record says so, and stays in the book.
- Sending the same record twice is refused.

**A member keeps their own copy:**
- Under My groups, a member can tap **Keep in my books** on a verified contribution. That makes a Money Out record in a book of theirs, marked "copy of group record", with a link.
- The group's record is the official one. The copy is theirs to keep or delete.

No money is ever counted in two places: links connect records, they never duplicate them.

## 1.7 Admin portal (Bukzora staff)

**Plans:**
- My Books plans: every limit editable, including receipt scans and voice records per day;
- Cooperatives plans: member bands, each with its limits and yearly price;
- which plan is the default for new books and groups.

**Feature switch:** turn My Books and Cooperatives on for chosen accounts during the pilot. They are hidden for everyone else until launch.

**Support:**
- find a person or group;
- see plan, limits used, and errors;
- **no access to book or group records**, unless the account owner opens a support view, as for businesses (ADR-039).

**Group payments:** offers, evidence and approval, as for businesses now.

**Measures:**
- My Books: active people, records, scans and links, answer rates;
- Cooperatives: active groups, members, collections, verification time;
- costs (AI reads) on the Costs page.

## 1.8 Language and help

- **Help:** every new screen has a help article, as the rule for business screens already requires (ADR-095). Zora answers questions about the new modules from those articles.
- **Pidgin:** all screen text is in English and Pidgin from the start. Group roles and kinds use the names people use (ajo, esusu, adashe, alajo), with the plain meaning beside them.
- **Wording:** public wording names no single country.

## 1.9 Not in scope

- Holding money: wallets, escrow, or collecting payments into Bukzora's accounts.
- Lending by Bukzora, and credit scores.
- Bank account linking or automatic bank checks (Phase 5).
- Phone codes (later).
- Native apps (later, if iPhone sharing matters enough).
