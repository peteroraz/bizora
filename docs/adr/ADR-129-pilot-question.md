# ADR-129: The pilot question in My Books

## Status

Accepted on 25 Dec 2026. From the My Books pilot plan (document 6, section 6.2, "Feedback": a short in-app question at week 2 and week 4) and the Phase 2 review in the roadmap, where it was the one gap left before the pilot (MB8). Builds on ADR-112 (accounts without a business), ADR-124 (pilot measures). Migration 0088.

## Decision

### The question

- **"How is My Books going?"**, with three answers: **Very useful**, **Somewhat useful**, **Not useful yet**.
- An optional comment, "What would make it better?", up to 500 characters.
- **Not now** puts it away for that week. It counts as an answer, so nobody is asked twice.
- The question says that Bukzora's team reads every answer.

### When

- After 2 weeks and after 4 weeks, counted from the person's first book, as the pilot measures count weeks.
- Only while My Books is switched on for them.
- Only the latest week due is asked: someone back after a month is asked about week 4, not week 2.
- On the My Books home, above everything else, until answered.
- The answer can't be kept on the phone with no network. The card says it needs the network, and the saved copy of the question is never kept (service worker `NOT_KEPT`), so an answered question doesn't come back offline.

### Stored

- `pilot_feedback`: person, product (`my_books`, with room for `cooperatives`), week, answer, comment, time.
- One row per person, product and week. Answering again keeps the first answer.
- The comment is cleaned to plain text. A Not now keeps no comment.

### Who reads it

- **Admin › Pilot measures › My Books › What people said:** how many gave each answer, by week, and the latest 50 comments, each with the person's name and a link to their page.
- This is the one place in the measures where something a person typed is shown. They wrote it to Bukzora, and the question says the team reads it.

### API

- `GET /api/v1/me/pilot-feedback` returns the week due, or null.
- `POST /api/v1/me/pilot-feedback` takes `{ week, answer, comment }`. A week not reached yet answers 409 `NOT_DUE`.
- Both are the person's own, signed in with their account, never on a shop phone.

## Tests

- API:
  - due at day 14, once;
  - due again at day 28;
  - not before;
  - the latest week only;
  - Not now counts and keeps no comment;
  - only with My Books on;
  - a week not reached is refused;
  - a bad answer or comment is refused;
  - the Admin tally and comments.
- E2e `my-books-pilot-question`: the card after two weeks, answered with a comment, and gone after.

## Consequences

- The pilot hears from people in their own words, at the two moments the plan names.
- The Cooperatives pilot can use the same table and card with product `cooperatives`.
