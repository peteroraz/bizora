/**
 * Compares Gemini models on your own photos, scans and voice notes (ADR-094), with Bukzora's real instructions.
 *
 *   pnpm --filter @bizora/api ai:compare --dir ~/ai-samples --project bizora-staging
 *
 * The folder holds one folder per kind of read, named as Bukzora names it (stock_in, sales, cart, products, statement,
 * stock_count, stock_change, stock_move, job). In each, a file is one sample, or a folder of files is one sample with
 * several pages. A sample may have the right answer beside it: delivery.jpg with delivery.expected.json, or
 * expected.json inside a folder, as {"rows": [{"product": "Peak Milk", "quantity": "12"}]}. products.txt (one name a
 * line) gives the AI your product names, as Bukzora does. See docs/runbooks/ai-models.md.
 */
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CAPTURE_FIELDS, CAPTURE_MAX_FILE_BYTES, CAPTURE_TARGETS, type CaptureTarget } from "@bizora/contracts";
import { sanitize } from "../modules/capture/capture.service.js";
import type { CaptureUsage } from "../modules/capture/capture-model.js";
import { VertexCaptureModel } from "../modules/capture/vertex-capture.model.js";
import { DEFAULT_MODELS, parseModelSpec, readCost, renderReport, scoreRows, summarize, type Row, type Run, type SampleResult } from "./ai-compare-score.js";

const MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".mp4": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".webm": "audio/webm",
  ".amr": "audio/amr",
  ".3gp": "audio/3gpp",
};

type Sample = { name: string; target: CaptureTarget; files: string[]; expected: Row[] | null; note: string | undefined };

async function readExpected(path: string): Promise<Row[] | null> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as { rows?: unknown };
    if (!Array.isArray(parsed.rows)) throw new Error("it has no \"rows\" list");
    return parsed.rows as Row[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`${path} could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function readText(path: string) {
  try {
    return (await readFile(path, "utf8")).trim() || undefined;
  } catch {
    return undefined;
  }
}

async function findSamples(dir: string): Promise<Sample[]> {
  const samples: Sample[] = [];
  for (const target of CAPTURE_TARGETS) {
    const folder = join(dir, target);
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        const files = (await readdir(path)).filter((name) => MIME[extname(name).toLowerCase()]).sort().map((name) => join(path, name));
        if (files.length) samples.push({ name: entry.name, target, files, expected: await readExpected(join(path, "expected.json")), note: await readText(join(path, "note.txt")) });
      } else if (MIME[extname(entry.name).toLowerCase()]) {
        const stem = basename(entry.name, extname(entry.name));
        samples.push({ name: stem, target, files: [path], expected: await readExpected(join(folder, `${stem}.expected.json`)), note: await readText(join(folder, `${stem}.note.txt`)) });
      }
    }
  }
  return samples;
}

function lagosToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

async function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: "string" },
      project: { type: "string", default: process.env.GOOGLE_CLOUD_PROJECT ?? process.env.DEVSHELL_PROJECT_ID },
      location: { type: "string", default: "global" },
      models: { type: "string", default: DEFAULT_MODELS.join(",") },
      currency: { type: "string", default: "NGN" },
      today: { type: "string", default: lagosToday() },
      out: { type: "string" },
    },
  });
  if (!values.dir) throw new Error("Give the samples folder: --dir ~/ai-samples");
  if (!values.project) throw new Error("Give the Google Cloud project: --project bizora-staging");
  const dir = resolve(values.dir.replace(/^~(?=\/|$)/, process.env.HOME ?? "~"));
  const specs = values.models.split(",").map(parseModelSpec);
  const samples = await findSamples(dir);
  if (samples.length === 0) throw new Error(`No samples found. Put files in folders named ${CAPTURE_TARGETS.join(", ")} inside ${dir}.`);
  const productNames = ((await readText(join(dir, "products.txt"))) ?? "").split("\n").map((line) => line.trim()).filter(Boolean);

  console.log(`${samples.length} samples × ${specs.length} models, in ${values.project}.`);
  const results: SampleResult[] = [];
  for (const sample of samples) {
    const files = [];
    for (const path of sample.files) {
      if ((await stat(path)).size > CAPTURE_MAX_FILE_BYTES) throw new Error(`${path} is over 8 MB, more than Bukzora sends. Use a smaller copy.`);
      files.push({ mimeType: MIME[extname(path).toLowerCase()] ?? "application/octet-stream", data: (await readFile(path)).toString("base64") });
    }
    const fields = CAPTURE_FIELDS[sample.target];
    const runs: Run[] = [];
    for (const { spec, model, thinking } of specs) {
      const vertex = new VertexCaptureModel({ project: values.project, location: values.location, model, thinking });
      const started = performance.now();
      let usage: CaptureUsage | null = null;
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 180_000);
      try {
        const answer = await vertex.extract(
          { target: sample.target, fields, files, note: sample.note, today: values.today, productNames, currency: values.currency },
          abort.signal,
          (used) => (usage = used),
        );
        const clean = sanitize(answer, fields);
        const rows = clean.rows as Row[];
        runs.push({ spec, model, seconds: (performance.now() - started) / 1000, usage, cost: usage ? readCost(model, usage) : null, rows, warnings: clean.warnings, transcript: clean.transcript ?? "", error: null, score: sample.expected ? scoreRows(sample.expected, rows) : null });
      } catch (error) {
        if (error instanceof Error && /default credentials/i.test(error.message)) {
          throw new Error("No Google sign-in found for Vertex AI. In Cloud Shell, run: gcloud auth application-default login");
        }
        runs.push({ spec, model, seconds: (performance.now() - started) / 1000, usage, cost: null, rows: [], warnings: [], transcript: "", error: error instanceof Error ? error.message : String(error), score: null });
      } finally {
        clearTimeout(timer);
      }
      const run = runs.at(-1);
      console.log(`  ${sample.target}/${sample.name} · ${spec}: ${run?.error ? `failed (${run.error.slice(0, 120)})` : `${run?.rows.length} rows${run?.score ? `, ${run.score.correct}/${run.score.total} right` : ""}`} in ${run?.seconds.toFixed(1)} s`);
    }
    results.push({ name: sample.name, target: sample.target, files: sample.files.map((path) => basename(path)), expected: sample.expected, runs });
  }

  const out = values.out ? resolve(values.out) : join(dir, "ai-compare-report.html");
  await writeFile(out, renderReport(results, specs.map((spec) => spec.spec), new Date().toISOString()));
  console.table(
    summarize(results, specs.map((spec) => spec.spec)).map((line) => ({
      model: line.spec,
      right: line.accuracy === null ? "—" : `${(line.accuracy * 100).toFixed(1)}%`,
      "seconds a read": line.averageSeconds.toFixed(1),
      "$ per 1,000 reads": line.costPer1000 === null ? "?" : line.costPer1000.toFixed(2),
      failed: `${line.failed}/${line.reads}`,
    })),
  );
  console.log(`Report: ${out}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
