import type { BusinessType, Role, TraderModule } from "@bizora/contracts";
import type { HelpArticle } from "./article.js";
import { editDistance, words } from "./words.js";

/**
 * Basic Zora's search (ADR-096): finds the help article that answers a question, without any AI model. It ranks
 * articles with BM25 over their title, the ways people ask about them, and their text. Pidgin phrases, synonyms and
 * spelling mistakes are read first. Then it picks the part of the article that answers the question.
 */

export type HelpEntry = Pick<HelpArticle, "id" | "title" | "short" | "module" | "roles" | "businessTypes" | "screens" | "asks" | "related" | "body"> & { broad?: boolean };

/** What Zora knows about the person asking, so it answers for them. */
export type HelpAsker = {
  role?: Role | string | null;
  businessType?: BusinessType | string | null;
  /** Parts of the app this person sees; articles about other parts are left out. Missing: no limit. */
  modules?: readonly (TraderModule | string)[] | null;
};

/**
 * Where help is asked from (ADR-127). In a business, help about My Books is left out; in My Books, only its own help
 * and the help about screens it shares with the business app, like the account and the screen lock.
 */
export type HelpPlace = "business" | "my-books";

const inMyBooks = (screen: string) => screen === "/me" || screen.startsWith("/me/");

/** The articles to answer from in a place. Build the index from these, so the other place's words don't count. */
export function helpFor<T extends Pick<HelpEntry, "module" | "screens">>(entries: readonly T[], place: HelpPlace): T[] {
  // My Books help covers groups too (ADR-131): both live under /me, outside any business.
  const personal = (module: string) => module === "my-books" || module === "cooperatives";
  return entries.filter((entry) => (place === "my-books" ? personal(entry.module) || entry.screens.some(inMyBooks) : !personal(entry.module)));
}

export type HelpSection = { heading: string | null; markdown: string };

export type HelpAnswer = {
  article: HelpEntry;
  score: number;
  /** sure: answer with it. likely: answer, and offer the others. unsure: say so and offer choices. */
  confidence: "sure" | "likely" | "unsure";
  /** Whether the person's role can do this; if not, Zora says who can. */
  allowed: boolean;
  /** The opening lines, and the part of the article that best answers the question. */
  intro: string;
  section: HelpSection | null;
};

type Field = { tokens: string[]; length: number };
type Doc = { entry: HelpEntry; title: Field; asks: Field[]; body: Field; sections: { section: HelpSection; tokens: Set<string> }[]; intro: string };

export type HelpIndex = { docs: Doc[]; df: Map<string, number>; vocabulary: string[]; averages: { title: number; asks: number; body: number } };

const WEIGHT = { title: 3, asks: 3, body: 0.6 };
const K1 = 1.2;
const B = 0.75;

function field(text: string): Field {
  const tokens = words(text);
  return { tokens, length: tokens.length };
}

/** Splits an article into its opening lines and its "## " sections. */
function sections(body: string) {
  const parts = body.split(/^## /m);
  const intro = (parts.shift() ?? "").trim();
  return {
    intro,
    sections: parts.map((part) => {
      const [heading = "", ...rest] = part.split("\n");
      return { heading: heading.trim(), markdown: rest.join("\n").trim() };
    }),
  };
}

export function buildHelpIndex(entries: readonly HelpEntry[]): HelpIndex {
  const df = new Map<string, number>();
  const docs: Doc[] = entries.map((entry) => {
    const split = sections(entry.body);
    const doc: Doc = {
      entry,
      title: field(entry.title),
      asks: entry.asks.map(field),
      body: field(entry.body),
      intro: split.intro,
      sections: split.sections.map((section) => ({ section, tokens: new Set(words(`${section.heading}\n${section.markdown}`)) })),
    };
    const seen = new Set([...doc.title.tokens, ...doc.asks.flatMap((ask) => ask.tokens), ...doc.body.tokens]);
    for (const token of seen) df.set(token, (df.get(token) ?? 0) + 1);
    return doc;
  });
  const average = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 1);
  return {
    docs,
    df,
    vocabulary: [...df.keys()],
    averages: {
      title: average(docs.map((doc) => doc.title.length)),
      asks: average(docs.flatMap((doc) => doc.asks.map((ask) => ask.length))),
      body: average(docs.map((doc) => doc.body.length)),
    },
  };
}

/** The question's words, with words the articles don't know swapped for the nearest one they do ("reciept"). */
function questionWords(index: HelpIndex, question: string) {
  const out: { word: string; weight: number }[] = [];
  let unknown = 0;
  for (const word of words(question)) {
    if (index.df.has(word)) {
      out.push({ word, weight: 1 });
      continue;
    }
    if (word.length < 5) {
      unknown += 1;
      continue;
    }
    // Short words are too easily something else ("lagos" is one letter from "logo"), so they are corrected less.
    const limit = word.length >= 8 ? 2 : 1;
    let best: string | null = null;
    let bestDistance = limit + 1;
    for (const known of index.vocabulary) {
      if (Math.abs(known.length - word.length) > limit || known[0] !== word[0]) continue;
      const distance = editDistance(word, known, limit);
      if (distance < bestDistance || (distance === bestDistance && best !== null && (index.df.get(known) ?? 0) > (index.df.get(best) ?? 0))) {
        best = known;
        bestDistance = distance;
      }
    }
    if (best) out.push({ word: best, weight: 0.8 });
    else unknown += 1;
  }
  return { query: out, unknown };
}

function bm25(index: HelpIndex, tokens: string[], length: number, average: number, query: { word: string; weight: number }[]) {
  let score = 0;
  const n = index.docs.length;
  for (const { word, weight } of query) {
    const tf = tokens.filter((token) => token === word).length;
    if (!tf) continue;
    const df = index.df.get(word) ?? 0;
    const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
    score += weight * idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * length) / average)));
  }
  return score;
}

function idf(index: HelpIndex, word: string) {
  const df = index.df.get(word) ?? 0;
  return Math.log(1 + (index.docs.length - df + 0.5) / (df + 0.5));
}

/** How much of the question an article covers, weighted by how telling each word is (0 to 1). */
function coverage(index: HelpIndex, doc: Doc, query: { word: string; weight: number }[], unknown: number) {
  const all = new Set([...doc.title.tokens, ...doc.asks.flatMap((ask) => ask.tokens), ...doc.body.tokens]);
  let have = 0;
  // Words no article knows ("weather", "jollof") count as missing, so a question about something else is not answered.
  let total = unknown * idf(index, "\u0000");
  for (const { word, weight } of query) {
    const value = idf(index, word) * weight;
    total += value;
    if (all.has(word)) have += value;
  }
  return total ? have / total : 0;
}

function allowedFor(entry: HelpEntry, asker: HelpAsker) {
  if (entry.roles === "all" || !asker.role) return true;
  return (entry.roles as readonly string[]).includes(asker.role);
}

function shownTo(entry: HelpEntry, asker: HelpAsker) {
  if (asker.businessType && entry.businessTypes !== "all" && !(entry.businessTypes as readonly string[]).includes(asker.businessType)) return false;
  if (asker.modules && !["home", "settings"].includes(entry.module) && !asker.modules.includes(entry.module)) return false;
  return true;
}

function bestSection(doc: Doc, query: { word: string; weight: number }[]): HelpSection | null {
  if (doc.sections.length === 0) return null;
  let best = doc.sections[0] ?? null;
  let bestScore = 0;
  for (const candidate of doc.sections) {
    const heading = new Set(words(candidate.section.heading ?? ""));
    const score = query.reduce((sum, { word, weight }) => sum + (candidate.tokens.has(word) ? weight : 0) + (heading.has(word) ? weight * 1.5 : 0), 0);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best?.section ?? null;
}

/** The best answers to a question, best first; empty when the question has no words Zora can use. */
export function searchHelp(index: HelpIndex, question: string, asker: HelpAsker = {}, limit = 3): HelpAnswer[] {
  const { query, unknown } = questionWords(index, question.slice(0, 300));
  if (query.length === 0) return [];
  const scored = index.docs
    .filter((doc) => shownTo(doc.entry, asker))
    .map((doc) => {
      const title = bm25(index, doc.title.tokens, doc.title.length, index.averages.title, query);
      // The closest way people ask about it counts, not the sum of all of them.
      const asks = Math.max(0, ...doc.asks.map((ask) => bm25(index, ask.tokens, ask.length, index.averages.asks, query)));
      const body = bm25(index, doc.body.tokens, doc.body.length, index.averages.body, query);
      const covered = coverage(index, doc, query, unknown);
      const allowed = allowedFor(doc.entry, asker);
      // Something the person can't do is still answered (so Zora can say who can), but after what they can do.
      // An overview's title and text touch many subjects; only the ways people ask for it count in full (ADR-099).
      const spread = doc.entry.broad ? 0.3 : 1;
      const score = (WEIGHT.title * title * spread + WEIGHT.asks * asks + WEIGHT.body * body * spread) * (0.5 + covered) * (allowed ? 1 : 0.7);
      return { doc, score, covered, allowed };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.doc.entry.id.localeCompare(b.doc.entry.id));

  const top = scored[0];
  const second = scored[1];
  return scored.slice(0, limit).map((hit, position) => {
    let confidence: HelpAnswer["confidence"] = "unsure";
    if (position === 0 && top) {
      const margin = second ? top.score / second.score : 2;
      if (top.covered >= 0.6 && top.score >= 12 && margin >= 1.15) confidence = "sure";
      else if (top.covered >= 0.4 && top.score >= 6) confidence = "likely";
    }
    return { article: hit.doc.entry, score: Math.round(hit.score * 100) / 100, confidence, allowed: hit.allowed, intro: hit.doc.intro, section: bestSection(hit.doc, query) };
  });
}

/**
 * The screen to open for an article: its first screen in the app, with a list instead of one record ("/app/sales/[id]" →
 * "/app/sales"). For My Books, a screen that needs no book or record ("/me/books/new"); the others need one.
 */
export function screenToOpen(entry: Pick<HelpEntry, "screens">, place: HelpPlace = "business"): string | null {
  for (const screen of entry.screens) {
    if (place === "my-books") {
      if (inMyBooks(screen) && !screen.includes("[")) return screen;
      continue;
    }
    if (!screen.startsWith("/app")) continue;
    const parts = screen.split("/");
    while (parts.length > 2 && /^\[.*\]$/.test(parts.at(-1) ?? "")) parts.pop();
    if (parts.some((part) => /^\[.*\]$/.test(part))) continue;
    return parts.join("/");
  }
  return null;
}
