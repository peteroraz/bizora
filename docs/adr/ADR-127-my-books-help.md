# ADR-127: Help in My Books

## Status

Accepted on 25 Dec 2026. From the My Books roadmap (`docs/plans/my-books-and-cooperatives/04-roadmap.md`), where help moved to before the pilot as its own small guide. Builds on ADR-095 (help articles), ADR-096 (Zora's search), ADR-099 (public guides) and ADR-113 (My Books). No migration.

## Context

My Books had no help. Its screens were left out of the help check, so each change to them carried a `Help-unchanged` line in its commit. People in the pilot would have had nowhere to look but the business guides, which talk about shops, sales and staff. And the business Zora, if it had My Books articles, would start answering "record money I lent" with a book instead of a customer's debt.

## Decision

### Articles

- Seven articles in `docs/help/my-books/`, with a new help module, `my-books`: starting a book, recording, receipts and speaking, correcting, confirmation links, categories and people, and reports.
- `my-books` is a help module only, not a trader module: nothing about a business's modules changes.
- Written for anyone keeping their own money, with the exact words of the screens, and no business words.

### Every My Books screen needs help

- `help:check` now needs every screen under `/me` explained, as it does under `/app`. A change to a `/me` screen needs its article changed too, or a `Help-unchanged` line, like the business app.
- The public pages are still left out: they explain themselves.

### Help in its place

- `helpFor(articles, place)` picks the articles to answer from. In the business, everything except `my-books`. In My Books, the `my-books` articles and any article that lists a `/me` screen. Today those are the screen lock and account security, which `/me/account` shares with Settings.
- The index is built from those articles only, so the other place's words don't change how answers are ranked. The business Zora's tuned and held-out scores are unchanged.
- `screenToOpen` takes the place. In My Books it opens only a screen that needs no book or record (`/me`, `/me/books/new`, `/me/account`).

### The Help screen in My Books

- `/me/help`, linked from the My Books header next to the account.
- On a phone under 640 px wide, the header's shop link shows only its icon (the name stays for screen readers and as a tooltip), so **My books**, the shop, Help, Account and **Sign out** fit on one line at 360 px.
- A search in the person's own words, with Zora's search, and every guide to open in place.
- Nothing is sent to Bukzora. The business Zora records questions against a business, and a person in My Books may have none. Recording My Books questions can come later if the pilot shows a need.
- The articles come with the app, so the screen works with no network once it has been opened.

### Public guides

The guides at `/guide` and the user manual get a **My Books** group, last, after the business app.

## Tests

- The help check needs `/me` screens explained and leaves public pages out.
- `helpFor` keeps each place's help apart; `screenToOpen` in My Books opens only screens with no book or record.
- `MY_BOOKS_QUESTIONS`: 16 questions in people's own words, each answered first by the right article.
- E2e `my-books-help`: the header link, the search, a guide opening in place, and no business help shown.

## Consequences

- The `Help-unchanged` lines for `/me` screens stop. Each My Books change now updates its article.
- Inviting people to a book has no screen yet, so it has no article. It gets one when it ships.
