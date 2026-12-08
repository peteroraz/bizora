# ADR-095: Help articles, the knowledge behind Zora

## Status

Accepted on 8 Dec 2026. The first step of Zora, Bizora's assistant. Basic Zora (answers from these articles, with no LLM) and Advanced Zora (a business partner on Gemini Flash-Lite, ADR-094) build on it.

## Context

The owner asked for an assistant that:
- knows everything about using Bizora;
- answers for the person's own business type and role;
- keeps its knowledge current whenever Bizora changes.

An assistant is only as good as what it is given to know. Bizora's knowledge of itself was spread out:
- the screens' wording (messages/en.json);
- ADRs written for developers;
- a user guide document made once, outside the repository.

Nothing kept any of these in step with the code.

## Decision

- **Articles live in the repository, under `docs/help/`.** There is one Markdown file per task a trader does: "record a sale", "count your stock". They are written in plain trader language, with the exact names of buttons and screens taken from messages/en.json.
- **Each article starts with a small YAML block:**
  - `id`, `title`;
  - `module`: the part of the app, so an article is offered only to people who see that part;
  - `roles`: who can do it;
  - `businessTypes`: which kinds of business it is for;
  - `screens`: the routes it explains;
  - `asks`: how people ask about it, in their own words, including Pidgin-flavoured phrasing;
  - `related` articles.
  This lets Zora answer for the person asking, and link to the screen.
- **A new package, `@bizora/help`,** reads and checks the articles. It uses a small YAML reader written for this format, with no new dependency, and validates with zod against the contracts' role, business-type and module lists.
- **`pnpm help:check` runs in CI** on every pull request. It fails when:
  - an article is invalid, or names a screen or related article that doesn't exist;
  - a screen under `/app` has no article (one placeholder route is excused, with its reason);
  - a screen's files changed on the branch but none of the articles that explain it did. A commit line `Help-unchanged: <why>` waives this for changes a trader doesn't see.
- **57 articles cover all 56 app screens,** plus sign-in, sign-up and the public storefront. They say plainly what Bizora does not do yet where people often ask.

## Consequences

- Help can no longer fall behind a screen without someone deciding so in a commit.
- Every pull request that changes a screen now also needs a help edit, or a one-line reason.
- The articles are checked for structure, not for truth. A wrong step is caught only by a person reading it, or later by unanswered questions in Zora.
- Basic Zora can search these articles on the server with a small open-source model, with no outside AI. The same articles can become Help pages in the app and on the public site.
