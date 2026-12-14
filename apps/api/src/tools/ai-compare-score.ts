/**
 * The parts of the AI model comparison (ADR-094) that need no network: list prices, scoring a model's rows against
 * the right answer, and the HTML report. The command itself is ai-compare.ts.
 */

/** List prices in US dollars per 1M tokens, standard, global, as of December 2026 (ADR-094). Check before relying on them. */
export const MODEL_PRICES: Record<string, { input: number; audio: number; output: number }> = {
  // Flash's standard price from 1 January 2027 ($0.75 / $3.75 until then).
  "gemini-3.8-flash": { input: 1.5, audio: 1.5, output: 7.5 },
  "gemini-3.5-flash-lite": { input: 0.3, audio: 0.3, output: 2.5 },
  "gemini-3.1-flash-lite": { input: 0.25, audio: 0.5, output: 1.5 },
};

export const DEFAULT_MODELS = ["gemini-3.8-flash", "gemini-3.1-flash-lite", "gemini-3.5-flash-lite"];

/** "gemini-3.1-flash-lite@low" is the model with thinking set to low; no "@" leaves the model's default. */
export function parseModelSpec(spec: string) {
  const [model = "", thinking] = spec.trim().split("@");
  if (!model) throw new Error(`"${spec}" is not a model.`);
  if (thinking !== undefined && !["minimal", "low", "medium", "high"].includes(thinking)) throw new Error(`"${thinking}" is not a thinking level: use minimal, low, medium or high.`);
  return { spec: spec.trim(), model, thinking: thinking as "minimal" | "low" | "medium" | "high" | undefined };
}

/** Cost of one read in US dollars, or null for a model with no known price. */
export function readCost(model: string, usage: { tokensIn: number; tokensOut: number; audioIn?: number }) {
  const price = MODEL_PRICES[model];
  if (!price) return null;
  const audio = Math.min(usage.audioIn ?? 0, usage.tokensIn);
  return ((usage.tokensIn - audio) * price.input + audio * price.audio + usage.tokensOut * price.output) / 1_000_000;
}

/** A cell as people mean it: case, spaces, currency signs and thousands separators don't matter; 12.0 is 12. */
export function sameValue(expected: unknown, got: unknown) {
  return normalize(expected) === normalize(got);
}

function normalize(value: unknown) {
  const text = String(value ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  const number = text.replace(/[₦$£€,\s]/g, "").replace(/^ngn|ngn$/g, "");
  if (/^-?\d+(\.\d+)?$/.test(number)) return String(Number(number));
  return text;
}

export type Row = Record<string, unknown>;
export type Score = { correct: number; total: number; missingRows: number; extraRows: number };

/**
 * How much of the right answer a model got. Each filled-in cell of the right answer is one point. Rows are paired
 * greedily (each right row with the unused model row sharing most cells), since a model may list them in another order.
 */
export function scoreRows(expected: Row[], got: Row[]): Score {
  const unused = got.map((_, index) => index);
  let correct = 0;
  let total = 0;
  let missingRows = 0;
  for (const want of expected) {
    const fields = Object.keys(want).filter((field) => String(want[field] ?? "").trim() !== "");
    total += fields.length;
    let best = -1;
    let bestCount = 0;
    for (const index of unused) {
      const count = fields.filter((field) => sameValue(want[field], got[index]?.[field])).length;
      if (count > bestCount) {
        best = index;
        bestCount = count;
      }
    }
    if (best === -1) {
      missingRows += 1;
      continue;
    }
    correct += bestCount;
    unused.splice(unused.indexOf(best), 1);
  }
  return { correct, total, missingRows, extraRows: unused.length };
}

export type Run = {
  spec: string;
  model: string;
  seconds: number;
  usage: { tokensIn: number; tokensOut: number; audioIn?: number } | null;
  cost: number | null;
  rows: Row[];
  warnings: string[];
  transcript: string;
  error: string | null;
  score: Score | null;
};

export type SampleResult = { name: string; target: string; files: string[]; expected: Row[] | null; runs: Run[] };

export type ModelSummary = {
  spec: string;
  reads: number;
  failed: number;
  scored: number;
  /** Share of right-answer cells the model got, over samples that have a right answer; null if none do. */
  accuracy: number | null;
  averageSeconds: number;
  /** Cost of all reads, and of 1,000 reads like these, in US dollars; null when the model's price is not known. */
  totalCost: number | null;
  costPer1000: number | null;
};

export function summarize(results: SampleResult[], specs: string[]): ModelSummary[] {
  return specs.map((spec) => {
    const runs = results.flatMap((result) => result.runs.filter((run) => run.spec === spec));
    const ok = runs.filter((run) => !run.error);
    const scored = runs.filter((run) => run.score && run.score.total > 0);
    const correct = scored.reduce((sum, run) => sum + (run.score?.correct ?? 0), 0);
    const total = scored.reduce((sum, run) => sum + (run.score?.total ?? 0), 0);
    const costs = ok.map((run) => run.cost);
    const known = costs.every((cost) => cost !== null) && ok.length > 0;
    const totalCost = known ? costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0) : null;
    return {
      spec,
      reads: runs.length,
      failed: runs.length - ok.length,
      scored: scored.length,
      accuracy: total > 0 ? correct / total : null,
      averageSeconds: ok.length ? ok.reduce((sum, run) => sum + run.seconds, 0) / ok.length : 0,
      totalCost,
      costPer1000: totalCost !== null ? (totalCost / ok.length) * 1000 : null,
    };
  });
}

const escape = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);

const percent = (value: number | null) => (value === null ? "—" : `${Math.round(value * 1000) / 10}%`);
const dollars = (value: number | null) => (value === null ? "price not known" : `$${value < 0.01 ? value.toFixed(5) : value.toFixed(2)}`);

function rowsTable(rows: Row[], fields: string[], expected: Row[] | null) {
  if (rows.length === 0) return `<p class="muted">No rows.</p>`;
  const head = fields.map((field) => `<th>${escape(field)}</th>`).join("");
  const body = rows
    .map((row) => {
      const cells = fields
        .map((field) => {
          const known = expected?.some((want) => String(want[field] ?? "").trim() !== "" && sameValue(want[field], row[field]));
          return `<td${expected && String(row[field] ?? "") !== "" ? ` class="${known ? "ok" : "off"}"` : ""}>${escape(row[field])}</td>`;
        })
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/** One self-contained page: the summary per model, then each sample with every model's rows side by side. */
export function renderReport(results: SampleResult[], specs: string[], when: string) {
  const summary = summarize(results, specs);
  const summaryRows = summary
    .map(
      (line) =>
        `<tr><td>${escape(line.spec)}</td><td>${percent(line.accuracy)}${line.scored ? ` <span class="muted">(${line.scored} checked)</span>` : ""}</td><td>${line.averageSeconds.toFixed(1)} s</td><td>${dollars(line.costPer1000)}</td><td>${line.failed ? `<span class="off">${line.failed}</span>` : "0"} of ${line.reads}</td></tr>`,
    )
    .join("");
  const samples = results
    .map((result) => {
      const fields = [...new Set([...(result.expected ?? []), ...result.runs.flatMap((run) => run.rows)].flatMap((row) => Object.keys(row)))];
      const expected = result.expected ? `<h4>Right answer</h4>${rowsTable(result.expected, fields, null)}` : `<p class="muted">No right answer given: judge the rows yourself.</p>`;
      const runs = result.runs
        .map((run) => {
          const head = `<h4>${escape(run.spec)} <span class="muted">· ${run.seconds.toFixed(1)} s · ${run.usage ? `${run.usage.tokensIn.toLocaleString("en")} tokens sent, ${run.usage.tokensOut.toLocaleString("en")} back` : "no token count"} · ${dollars(run.cost)}${run.score && run.score.total ? ` · ${run.score.correct} of ${run.score.total} right${run.score.missingRows ? `, ${run.score.missingRows} rows missing` : ""}${run.score.extraRows ? `, ${run.score.extraRows} extra rows` : ""}` : ""}</span></h4>`;
          if (run.error) return `${head}<p class="off">Failed: ${escape(run.error)}</p>`;
          const notes = [run.transcript ? `<p class="muted">Heard: ${escape(run.transcript)}</p>` : "", ...run.warnings.map((warning) => `<p class="muted">Warning: ${escape(warning)}</p>`)].join("");
          return `${head}${notes}${rowsTable(run.rows, fields, result.expected)}`;
        })
        .join("");
      return `<section><h3>${escape(result.name)} <span class="muted">· ${escape(result.target)} · ${result.files.map(escape).join(", ")}</span></h3>${expected}${runs}</section>`;
    })
    .join("");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Bukzora AI model comparison</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:72rem;padding:0 1rem;color:#1d2433}
h1{font-size:1.5rem}h3{margin:2rem 0 .5rem;border-top:1px solid #d8dde6;padding-top:1rem}h4{margin:1rem 0 .25rem;font-size:1rem}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{border:1px solid #d8dde6;padding:.25rem .5rem;text-align:left;vertical-align:top}
th{background:#f3f5f8}.muted{color:#667085;font-weight:normal}.ok{background:#e7f6ec}.off{background:#fdecec}
</style></head><body>
<h1>Bukzora AI model comparison</h1>
<p class="muted">Run ${escape(when)} on ${results.length} samples. Prices are Google's list prices in US dollars (ADR-094). Green cells match the right answer, red ones do not.</p>
<table><thead><tr><th>Model</th><th>Right</th><th>Time per read</th><th>Cost of 1,000 reads like these</th><th>Failed</th></tr></thead><tbody>${summaryRows}</tbody></table>
${samples}
</body></html>
`;
}
