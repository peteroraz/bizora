# ADR-096: Basic Zora, answers from the help articles with no AI

## Status

Accepted on 8 Dec 2026. Builds on ADR-095 (help articles) and ADR-085 (Help and the support inbox). Advanced Zora, the business partner on Gemini Flash-Lite (ADR-094), comes later.

## Context

The owner wants an assistant that:
- answers "how do I…" questions about every feature;
- is personal to the person's business type and role;
- keeps its knowledge current as Bizora changes.

The basic version must not rely on a free LLM API. Our plan was to search the help articles on the server with a small open-source language model. That model can't be downloaded or tested from the environment Bizora is built in (the model host is blocked). It would also add a pinned model download to the API image.

## Decision

- **Zora searches the articles with code alone, on the phone.**
  - `@bizora/help/search` builds a BM25 index over each article's title, its "asks" lines (the closest one counts) and its text.
  - Questions and articles are read the same way:
    - Nigerian Pidgin and everyday phrases are mapped to plain words ("how I go" → how, "e no dey" → not, "buy now pay next week" → credit, "sales girl" → staff);
    - filler words are dropped;
    - a light stemmer joins word forms ("counting", "counts", "counted");
    - synonyms are joined (workers → staff, goods → stock, delete → remove);
    - spelling mistakes are corrected to a known word. The correction is limited, because "lagos" must not become "logo".
  - The best "## " section of the article is shown, with its opening lines and the screen to open.
- **Personal:** the app passes the person's role, the business type and the menu parts the business uses.
  - Articles for other business types, or for parts the person doesn't see, are left out.
  - An article the role can't do is still answered, after others, with "Ask someone who can: Owner, Manager".
  - The greeting uses the person's and the business's names. Suggestions are chosen for the role.
- **Confidence:** each answer is **sure**, **likely** or **unsure**.
  - Confidence depends on the score, how much of the question the article covers, and the gap to the next answer.
  - Words no article knows ("weather", "jollof") count as missing, so off-topic questions are never answered as sure.
  - When unsure, Zora lists its best guesses and offers **Tell Bizora support**, which copies the question into a report.
- **Knowledge stays current:**
  - `@bizora/help` writes `dist/articles.json` from `docs/help` at build time. A broken article fails the build.
  - Turbo's cache includes `docs/help`, and the web image copies `docs/help`.
  - The app loads the articles in their own file when Help opens, never with the quick sale.
  - With ADR-095's CI check, a changed screen ships with its changed help.
- **What people asked:**
  - The app records each question in `zora_questions` (migration 0071), with:
    - the article given;
    - the confidence;
    - the screen;
    - the role;
    - later, whether it helped.
    The text is limited to 300 characters. It is limited to 200 questions per person per day. Questions are deleted after 180 days.
  - People can only mark their own questions.
  - Bizora staff who read cases see **Zora questions** in the admin portal: totals, the articles that answered, and the questions Zora missed or that didn't help.
- **Measured quality, guarded by tests:**
  - 120 questions written as traders type them were used to tune the search: 95.0% right first time, 99.2% in the top three.
  - 40 more written after tuning and never tuned on: 84.6% first and 97.4% in the top three when written; 87.2% / 97.4% once the Help article gained its Zora lines.
  - Six off-topic questions are never "sure".
  - Tests fail if a change lowers these below 93% / 98% (tuned) and 82% / 95% (held out).

## Consequences

- Basic Zora costs nothing per question. It works on every plan, and keeps answering on the phone once Help has opened.
- It matches words, not meaning. A question worded unlike any article or its asks can miss: about 1 in 7 new questions isn't answered first time. The admin page shows these, so asks can be added. A meaning-matching model can be added later on top, if the misses call for it.
- Each new feature needs good "asks" lines, as well as steps.
- Pidgin handling covers common phrases only. Hausa, Igbo and Yoruba aren't understood yet.
