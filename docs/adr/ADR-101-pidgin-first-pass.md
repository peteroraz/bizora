# ADR-101: Pidgin (test), first pass

## Status

Accepted on 11 Dec 2026. Builds on the language setting (next-intl with English fallback for untranslated phrases). The word list and style are in `docs/i18n/pidgin.md`; the owner approved them on 11 Dec.

## Context

The owner put Pidgin after financial reports and before Advanced Zora, and chose on 11 Dec:
- **app screens first:** the screens traders use most;
- **reviewed by the owner and 2–3 traders** before it is called finished, so it shows as **Pidgin (test)**;
- **light Pidgin:** everyday market Pidgin with the English words traders already use.

Settings listed Pidgin, Hausa, Igbo and Yoruba, but none of them had any translated words, so picking one changed nothing.

## Decision

### What is translated
The first pass covers the screens traders use most: sign-in, registration and setup, the menu, Home, New sale and Sales, held sales, Stock, Customers and follow-ups, Debtors, Money (cash, expenses, money in or out, profit, transfers to check, discounts and cancellations, POS cash-out) and Notifications. That is 1,157 phrases.

Any phrase not yet translated shows in English, as before.

### What stays English
- **Short buttons that traders already say in English**, for example Save, Cancel and Send.
- **Names:** Bizora, Zora, WhatsApp, plan names, product and shop names.
- **The screen name Debtors**, as in the word list.
- **What customers see:** receipts, invoices, statements, WhatsApp messages to customers, emails and the Bizora Online page. These namespaces cannot be translated: a test fails if they are.
- **Legal text, Bizora's public website and guides, and the Admin portal.**
- **Example texts** that show a trader what to type or say (a voice sale example, a list of names).
- **The second pass** covers Staff, Settings, Reports, Online, Help and the rest.

### Money and dates look the same
The CLDR data for `pcm` spells months and days in a way traders do not use (for example "Disẹ́mba"). So money, numbers and dates are formatted with `en-NG` when the language is Pidgin:
- `formatLocale()` and the `useFormatLocale()` hook in `apps/web/src/i18n/format-locale.ts`;
- every place that formatted with the raw locale uses them.

The language picker still reads the raw locale, so it shows Pidgin as chosen.

### Only languages with words are offered
Settings offers **English (Nigeria)** and **Pidgin (test)**. Hausa, Igbo and Yoruba are hidden until they are written and tested with speakers. Their empty files stay.

### Checks that keep it safe
`apps/web/src/i18n/pidgin.test.ts` fails if a Pidgin phrase:
- has no English phrase with the same key;
- changes the placeholders, plural or select options, or tags of the English, parsed with `@formatjs/icu-messageformat-parser`;
- is in a namespace that must stay English;
- is empty;
- turns a label of up to 22 letters into one longer than 26 letters and 1.7 times the English.

`apps/web/e2e/pidgin.e2e.ts` switches an owner to Pidgin in Settings, checks the main screens speak Pidgin, money and dates look as in English, product names stay as typed, and switches back. With `PIDGIN_SHOTS=<folder>` it also saves a phone-size picture of each screen for review.

## Consequences

- Traders who read Pidgin more easily than English can use the main screens in Pidgin.
- The owner and 2–3 traders review the screens. "(test)" comes off once they agree.
- New English phrases on these screens show in English for Pidgin users until someone translates them. The test does not require every phrase to be translated.
- Zora's answers and the help articles stay English for now.

## Second pass (12 Dec 2026)

The owner chose the second pass before Advanced Zora, before the traders' review of the first pass came back. It uses the same word list. Changes from the review apply to both passes.

**Translated:** 1,231 more phrases, 2,388 in all. They cover:
- Settings, Staff and shop phones (with the shop-phone sign-in screen), Reports and the sales report;
- Bizora Online with its orders and questions, plans and upgrading, Help and Zora's screen;
- jobs, imports, price lists, deliveries with charges, bank lines, suppliers, opening hours and locks;
- transfers and counts, reorder, attributes, serial numbers, batches and expiry, categories;
- photo and voice reading, and barcode scanning.

**Kept in English, beyond the first pass:**
- **Column names of import tables and bank statements.** The empty templates are made from these names, and Bizora reads files back by the English names. A Pidgin template would not import.
- **Unit names and job names.** Units are printed on receipts; job names are the words used across the business.
- **WhatsApp replies to customers** from orders and questions, which customers read.
- **What goes to Bizora support** with a report, such as "I asked Zora…".
- **Wording that names what customers see** ("Ask for price", "In stock, Few left or Out of stock") stays as the storefront shows it, inside a Pidgin sentence.
- **Short labels and buttons** that traders already say in English, as in the first pass.

About 870 phrases stay English in all. They are the kinds above and the short first-pass labels. The browser test covers Staff, Settings, Reports, Online and Help in Pidgin too.
