# AI models: checking Flash-Lite on your own photos and voice notes

Bukzora uses **Gemini 3.1 Flash-Lite** on Vertex AI for all its AI (ADR-094). It is about a sixth of the price of Gemini 3.8 Flash, which Bukzora used before. Use this check to see how well it reads your shops' real delivery notes, price lists and voice notes. Run it before relying on Flash-Lite, and again whenever you think of changing model.

The check reads every sample with each model, using Bukzora's real instructions. It writes a report with:
- each model's answer side by side;
- how much it got right, where you give the right answer;
- how long each read took;
- what 1,000 reads like these would cost.

## 1. Collect samples

Make a folder in Cloud Shell, for example `~/ai-samples`, with one folder for each kind of read you want to check. The folder names must match these:

| Folder | What goes in it |
|---|---|
| `stock_in` | Delivery notes, supplier invoices, or voice notes of goods received |
| `products` | Price lists or stock books, to set up products |
| `sales` | A sales book page, or voice notes of past sales |
| `cart` | A voice note of a sale as said at the counter ("two Peak Milk, one Milo…") |
| `stock_count` | A shelf count sheet, or a voice note of a count |
| `stock_change` | Damaged, missing or found goods |
| `stock_move` | Goods moved between shops |
| `statement` | A bank statement page |
| `job` | A voice note describing a job (mechanic, tailor…) |

In each folder:
- **One file is one sample.** Use a photo (`.jpg`, `.png`), a scan (`.pdf`) or a voice note (`.ogg`/`.opus` from WhatsApp, `.m4a`, `.mp3`, `.wav`).
- **For a sample with several pages,** put the pages in a folder of their own.
- **To have it scored,** give the right answer beside the sample: `delivery.jpg` with `delivery.expected.json`, or `expected.json` inside a sample folder:
  ```json
  { "rows": [ { "product": "Peak Milk", "quantity": "12", "unitCost": "9500" } ] }
  ```
  Only fill in what you want checked. Capital letters, spaces, `₦` and commas don't matter.
  - To see the field names for each kind, run the check once without answers: the report shows them as column headings.
- **Optional extras:**
  - `products.txt` in the main folder: your product names, one a line, as Bukzora gives them to the AI.
  - `delivery.note.txt`: a note typed with the sample.

**How many samples:** at least 20 real ones gives a fair picture. Use photos as your staff actually take them, including dim or crooked ones, and voice notes from busy shops.

**Privacy:** these are real business records. Keep the folder in your own Cloud Shell. The check sends them only to Vertex AI in your own project, as Bukzora does.

## 2. Run the check

In Cloud Shell:

```sh
cd ~/bizora && git pull
corepack enable && pnpm install
pnpm turbo build --filter=@bizora/api^...        # builds the shared parts the check uses
gcloud auth application-default login            # once, if asked
pnpm --filter @bizora/api ai:compare --dir ~/ai-samples --project bizora-staging
```

By default it compares:
- `gemini-3.8-flash`: Bukzora's previous model;
- `gemini-3.1-flash-lite`: Bukzora's model now;
- `gemini-3.5-flash-lite`: a newer Flash-Lite at a slightly higher price.

To choose models, add `--models`. Add `@low` (or `@minimal`, `@medium`, `@high`) to set how much the model thinks first:

```sh
pnpm --filter @bizora/api ai:compare --dir ~/ai-samples --project bizora-staging \
  --models gemini-3.1-flash-lite,gemini-3.1-flash-lite@low,gemini-3.1-flash-lite@high
```

Each read costs a fraction of a cent. 50 samples across three models costs well under $1.

## 3. Read the report

The terminal prints a summary, and the full report is saved as `~/ai-samples/ai-compare-report.html`. To open it, either:
- in the Cloud Shell editor, right-click the file and choose **Download**, then open it in your browser; or
- run `cloudshell download ~/ai-samples/ai-compare-report.html`.

For each model the report shows:
- **Right**: the share of the right-answer cells it got. In the sample tables, green cells match the right answer and red ones don't.
- **Time per read** and **cost of 1,000 reads**.
- **Failed**: reads that got no answer.

## 4. Decide

- **Flash-Lite is within a few points of Flash:** keep it. This is the expected outcome.
- **Flash-Lite clearly misses on one kind of read** (often handwriting or noisy voice notes):
  1. Try it with `@high`, or try `gemini-3.5-flash-lite`.
  2. Then change Bukzora's model in `terraform.tfvars` and apply:
     ```hcl
     vertex_model    = "gemini-3.5-flash-lite"
     vertex_thinking = "high"     # optional: minimal, low, medium or high
     ```
  3. Run `terraform apply`.
  4. Change the AI prices under Admin portal › **Costs** › **Prices and fixed costs**, so the cost figures follow the new model.

Bukzora's AI prices are set for Flash-Lite: $0.25 per million tokens sent and $1.50 per million back. They apply from the day ADR-094 was deployed.
