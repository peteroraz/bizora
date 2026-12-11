/**
 * Writes dist/articles.json from docs/help at build time (ADR-096): what the app's Basic Zora searches. A broken
 * article fails the build, so Zora never ships half its knowledge.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadArticles } from "./load.js";
import type { HelpEntry } from "./search.js";

const root = join(import.meta.dirname, "../../..");
const { articles, problems } = await loadArticles(join(root, "docs/help"));
if (problems.length || articles.length === 0) {
  console.error(`Help articles could not be bundled:\n${problems.join("\n") || "no articles found in docs/help"}`);
  process.exit(1);
}
const entries: HelpEntry[] = articles.map(({ id, title, short, module, roles, businessTypes, screens, asks, related, body, broad }) => ({ id, title, short, module, roles, businessTypes, screens, asks, related, body, ...(broad ? { broad } : {}) }));
await mkdir(join(import.meta.dirname, "../dist"), { recursive: true });
await writeFile(join(import.meta.dirname, "../dist/articles.json"), `${JSON.stringify({ articles: entries })}\n`);
console.log(`Bundled ${entries.length} help articles for Zora.`);
