# ADR-142: The shop's official payment account, against a taken-over WhatsApp line

## Status

Accepted on 2 Jan 2027. The owner raised the risk in a voice note:
- a shop's WhatsApp line is hijacked;
- a customer chats from the online shop;
- the thief agrees the sale and sends their own account number.

Of the protections proposed, the owner chose two: the account shown before the chat, and slow, loud account changes. Not chosen for now: a "check an account number" box, and a "my WhatsApp was taken" switch.

## Context

Bukzora Online (ADR-078) showed no payment details. Every WhatsApp button opened a chat with the shop's number, and whoever held that line decided where the customer paid. Anything sent from the line is under the thief's control. Only what Bukzora shows, and what sits in the customer's own chat, is not.

## Decision

- **One official account per shop.** The owner sets it on Bukzora Online › Where customers pay: bank, account name, account number (5 to 34 letters and digits, so IBANs fit). Only the owner can set it, after "Confirm it's you" (ADR-126, `change_payment_details`). Administrators see it; managers don't see the Online screen at all.
- **Shown before WhatsApp opens.** On the storefront's pages (welcome page, goods, item pages), one listener catches every tap on a chat link to the shop's number. It first shows the account, with a warning: the shop never changes this account in a chat, don't pay into another one, call the shop first. The customer taps **Continue to WhatsApp**. Share links (`wa.me/?text=`) are left alone. Without an account set, links open WhatsApp as before. The dialog is a native `<dialog>`, so storefront pages stay light.
- **In the customer's own chat.** The WhatsApp message gains a line "Payment details: …/<handle>/pay". The message is written on the customer's phone, so the thief can't change it. The order list (ADR-092) opens WhatsApp itself after saving the order, so it shows the account in the sheet and adds the same line.
- **`/<handle>/pay`.** A public page with the account, the same warning, and the day it changed if that was in the last 30 days. Never listed by search engines.
- **Slow and loud changes.** Each set, change or removal is a new row in `online_payment_accounts` (migration 0098), never a rewrite.
  - A shop's very first account shows at once. Every later change or removal waits **24 hours**, while customers keep seeing the old account.
  - A new change replaces a waiting one and restarts the 24 hours. Setting the current account again cancels the waiting change.
  - The owner can **Cancel change** at any time before it takes effect.
  - Every owner is emailed at each step (set, change started, removal started, cancelled). The emails say to cancel and change the password if it wasn't them.
  - The database refuses deletes and edits, except cancelling a change that hasn't taken effect, once.
  - Audit events record each step with the bank and the last four digits.
- **A tip** on the card to turn on WhatsApp two-step verification and never share its 6-digit code, the usual way lines are taken.

## Consequences

- A customer who comes through the storefront sees the real account before any chat, and has its link in their own messages.
- A thief who gets into the owner's Bukzora account can't switch the account quietly: they'd have to hold it for 24 hours while every owner has an email telling them to cancel.
- Not protected: a customer who only has the phone number and never opens the shop. The strongest fix is still payment links through a payment provider that checks the account name, which is on the roadmap.
- The account isn't checked against the bank. We show the name the owner typed, and customers can compare it with the name their bank app shows before they send.
- Receipts and invoices keep their own payment words (ADR-126 guards those). Showing this account on them could follow.
