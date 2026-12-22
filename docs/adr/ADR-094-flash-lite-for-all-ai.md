# ADR-094: Gemini 3.1 Flash-Lite for all of Bizora's AI

## Status

Accepted on 8 Dec 2026. Changes the default model chosen in ADR-018. Prices in ADR-093's cost monitoring follow. ADR-119 (21 Dec 2026) adds raw recordings, rows streamed as they are read, and minimal thinking on staging.

## Context

AI reads (photos, scans and voice notes) are Bizora's cost that grows fastest (ADR-093). They ran on Gemini 3.8 Flash. Its introductory price of $0.75 / $3.75 per 1M tokens (in / out) rises to $1.50 / $7.50 on 1 January 2027. The planned assistant (Zora) would add more AI calls.

Cheaper models were compared on list price per 1M tokens (in / out):

| Model | Price |
|---|---|
| Gemini 3.8 Flash (from Jan) | $1.50 / $7.50 |
| Gemini 3.5 Flash-Lite | $0.30 / $2.50 |
| Gemini 3.1 Flash-Lite | $0.25 / $1.50; $0.50 for sound |
| OpenAI gpt-5.4-nano | $0.20 / $1.25 |
| Mistral Small 4 | about $0.15 / $0.60 |
| DeepSeek V4.1 Flash | $0.30 / $1.20 at peak |

Once on a "lite" model, every provider costs about $1–3 per 1,000 reads. Moving to another provider would save cents. It would also add a contract, keys, a data-protection agreement and another service to watch. DeepSeek's own API keeps data in China, which is not suitable for traders' records.

## Decision

- **Gemini 3.1 Flash-Lite on Vertex AI** (`gemini-3.1-flash-lite`) for every AI need: capture now, and Zora later. It is generally available on the `global` endpoint, with no retirement date announced. It stays in Bizora's own Google Cloud project, on the paid tier, where prompts are not used for training.
- `VERTEX_MODEL` defaults to it in the API and in Terraform (`vertex_model`).
- A new `VERTEX_THINKING` setting (Terraform `vertex_thinking`: minimal, low, medium or high) sets how much the model thinks before answering. When unset, the model uses its own default.
- **Costs:** migration 0070 prices AI tokens at Flash-Lite's $0.25 / $1.50 from the day it runs. It removes Flash's 2027 rise. Days before keep Flash's price.
  - The meter counts all tokens sent at one price, so voice notes (billed at $0.50 for sound) are slightly under-counted. Google's own bill, read daily, has the exact figure.
  - The model now reports how many tokens were sound.
- **A comparison tool,** `pnpm --filter @bizora/api ai:compare` (docs/runbooks/ai-models.md):
  - It runs the owner's real photos and voice notes through several models, with Bizora's real instructions and clean-up.
  - It scores them against right answers where given.
  - It writes an HTML report of accuracy, time and cost per 1,000 reads.
  - It runs in Cloud Shell against the owner's own project, and the samples never leave it.
- Everything reaches the model through the `CaptureModel` interface. A later move to another model or provider is a setting or one new class, not a rewrite.

## Consequences

- AI reads cost about a sixth of what they would on Flash from January: about $2.50 per 1,000 typical reads instead of about $15.
- Flash-Lite may read hard handwriting or noisy voice notes less well than Flash. This was not measured before switching, as no real samples were at hand. The comparison tool is how to measure it. If one kind of read suffers, `vertex_model` / `vertex_thinking` change it back or up with one Terraform apply.
- After switching models, the AI prices in Admin › Costs must be changed by hand. Bizora keeps one AI price at a time, not one per model.
