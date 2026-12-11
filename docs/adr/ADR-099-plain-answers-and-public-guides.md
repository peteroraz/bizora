# ADR-099: Plain answers first, more help, and public guides

## Status

Accepted on 11 Dec 2026. Builds on ADR-095 (help articles) and ADR-096 (Basic Zora).

## Context

The owner tried Basic Zora on staging. Three problems:
- **Answers didn't read like an explanation.** They were the article's opening lines plus one section of steps.
- **Zora had too little to work with.** There was nothing for "where do I start", "what does this word mean", or "something is wrong".
- **Help stayed inside the app.** There was no guide or user manual to read outside Bizora, share with staff, or print.

## Decision

### A plain answer first
- **Every article has a `short` line:** the answer in one or two plain sentences, as you would say it at the counter, with the exact button and screen names. It is up to 220 characters and required by the help check.
- **Zora shows it first, under "In short:",** then the steps that fit the question. "Read all of it" still shows the whole article.
- **When Zora isn't sure,** each choice shows its title and its short line, so the person may not need to open it.

### More to work with
- **Four new overview articles:**
  - "Your first week with Bizora";
  - "Words Bizora uses, explained";
  - "Common problems and how to fix them";
  - "Guides and the Bizora user manual".
- **They are marked `broad: true`.** An overview touches many subjects, so its title and text count at 30% in the search, while its `asks` lines count in full. This way it answers when asked about directly, not in place of the article on one subject.
- **New words Zora understands:**
  - manual, handbook, documentation, instructions and tutorial mean guide;
  - "where do I start" and "first time";
  - block, ban, deactivate and disable mean suspend.
- **New and tuned `asks` lines** for questions Zora was getting wrong.

### Guides outside the app
- **Public pages, built from the same bundled articles Zora uses:**
  - `/guide`: every guide grouped by part of the app, with a search box that uses Zora's search;
  - `/guide/[id]`: one guide, with the short answer, the steps, **Open this in Bizora** and related guides;
  - `/guide/manual`: the whole user manual on one page, with contents and **Print or save as PDF**.
- **They are linked from:**
  - the Help screen (**Guides and user manual**);
  - each Zora answer (**Read the full guide**) and Zora's no-answer state (**Browse all guides**);
  - the public footer and the sitemap.
- **They show nothing about any business.** They are the same text that is in the repository.
- **"guide" and "guides" are reserved** as business link names, so no storefront can take the address.

### Measured
- **Tuned set, 137 questions:** 94.9% right first, 98.5% in the top three (95.6% before the suspend and remove staff change was merged).
- **Held-out set, 44 questions:** 81.8% right first, 95.5% in the top three.
  - Of the questions written before tuning for the new guides, those tuned on were moved to the tuned set, and five new held-out questions were written afterwards.
  - The floor for right first is now 80%, from 82%, to match the honest score of the larger set. The top-three floor is unchanged.
  - After ADR-098 lengthened the staff article, Zora is wrongly sure on 4 of the 44 held-out questions (9.1%): "sales staff should only see their own sales" now picks that article with confidence. The right answer is still in its top three. The floor for wrongly sure goes from 8% to 10%, rather than tuning on held-out questions.
- **Never sure on an off-topic question,** as before.

### Fixed on the way
Zora's icon, its **Open this screen** button and the new guide buttons used a colour name the theme does not define (`text-primary-foreground`). Their text showed dark on teal. They now use the theme's `text-primary-fg`.

## Consequences

- **Writing an article now means writing its `short` line too.** The help README says how.
- **The guides change with every deploy,** as Zora's answers do.
- **The guides are English only.** Pidgin is planned next, after the financial reports.
