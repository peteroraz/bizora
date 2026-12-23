# ADR-121: Live voice sales: words as they are said, several sales one after another

## Status

Accepted on 23 Dec 2026, at the owner's request. Builds on ADR-040 (voice sales read on the phone), ADR-057 (several sales in one go) and ADR-119 (faster voice reads). No migration.

## Context

A busy provision shop sells to one customer after another. The owner wants the trader to:
- say "Sunrise bread 2 loaves, 3k";
- pause;
- say "A pack of KK pure water 700, 4 JC bottle water 1500";
- see the words as he speaks;
- when he stops, check and confirm each one as a separate sale, for the same customer or different ones.

The response must be fast and cheap. Before this change, a voice sale was either:
- recorded and read after Stop on the phone, which needs a 66 MB download and takes seconds on cheap phones; or
- sent to Bukzora AI, which costs AI credits (ADR-120) and is read only after Stop.

Neither showed words while speaking. The phone's sale reader also expected the quantity before the product ("2 loaves of sunrise bread"). It read nothing from the product-first order traders use.

## Decision

### Words from the browser's own speech-to-text

- When the browser offers speech recognition (`SpeechRecognition` or `webkitSpeechRecognition`: Chrome on Android, Safari on iPhone) and the phone is online, the voice panel offers **Say sales one after another** first.
- `LiveListener` (`lib/voice/live.ts`):
  - listens continuously, in `en-NG` first, falling back to the browser's own English;
  - shows words still being worked out, greyed;
  - when the browser stops after a silence, starts again by itself until the person pauses or stops;
  - reports a refused microphone or a lost network in plain words.
- The browser's maker turns the sound into words (Google on Android, Apple on iPhone). Bukzora gets only the words.
  - The screen says so under the buttons, and so does the help article.
  - The privacy notice should say so too. That wording is left to the owner and the legal review, as with the Terms in ADR-120.
- Nothing about this costs Bukzora: no AI credits are used.

### Several sales one after another

- Each sale is a card:
  - the words said so far;
  - the products found, how many and the total, read on the phone with the same rules as every voice sale (`parseSpokenSale`, `buildReview`) as the words arrive.
- **Next sale** starts a new card, and keeps words still being worked out with the sale they were said for.
- **Pause** stops listening without ending the sale. **Resume** carries on in the same card.
- **Same customer as before** joins a card to the one before it. **Remove** drops one.
- **Stop** waits for the last words, then opens the usual review of ADR-057, one sale at a time ("Sale 1 of 2"). The person chooses the customer and payment and taps **Confirm sale**. Leaving a sale out saves nothing for it. **Nothing is saved without a confirmation**, and voice sales are never confirmed automatically.
- Each confirmed sale is its own outbox item with its own ID, online or offline, as before.

### The product said first

- `parseSpokenSale` now also reads "sunrise bread 2 loaves, 3k" and "Emeka bought rice 2 bags".
- It does this only when a unit is said after the number, so a price after a product ("rice 75k") is never taken for a quantity.
- The buying word and the buyer stay out of the product.
- The usual order reads as before.

### Where it is offered, and where not

- The offer is shown only online and where the browser has speech recognition.
- Elsewhere (offline, Firefox, some in-app browsers) the panel is as before: offline voice, Bukzora AI, or typing.
- It loads with the voice panel, after Quick sale opens, so the Quick sale script budget (ADR-057) is not touched.

## Consequences

- The words show at once. When the trader taps Stop, every sale has already been read, so the review opens straight away, whatever the number or length of the sales.
- Accuracy now depends on the browser's speech service. Product nicknames and Pidgin may be misheard, so every card marks items not found for checking, and every review says to check numbers.
- A run of sales can be longer than the 30 seconds of a recording (ADR-057), because listening restarts by itself.
- Tests:
  - `live-voice-sales.e2e.ts`, with the browser's speech service replaced by a script: words live, silence and restart, Next sale, Pause and Resume, joining, nothing saved before Confirm, each sale saved, and the old panel where the browser has no speech recognition;
  - `spoken-sale.test.ts`, for the product said first.
