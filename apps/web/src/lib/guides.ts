import bundle from "@bizora/help/articles.json";
import type { HelpEntry } from "@bizora/help/search";

/**
 * Bukzora's help articles as public guides (ADR-099): the same text Zora answers from, bundled at build time, so the
 * website, the user manual and Zora never disagree. Nothing here is about any one business.
 */
export const GUIDES: HelpEntry[] = (bundle as { articles: HelpEntry[] }).articles;

/** Parts of the app, in the order a trader learns them, then My Books (ADR-127), which needs no business. */
export const GUIDE_GROUPS = ["home", "sales", "jobs", "stock", "customers", "debtors", "money", "staff", "online", "enquiries", "reports", "settings", "my-books", "cooperatives"] as const;

export type GuideGroup = (typeof GUIDE_GROUPS)[number];

/** The guides of each part of the app that has any, getting-started first, then by title. */
export function guidesByGroup() {
  return GUIDE_GROUPS.map((group) => ({
    group,
    guides: GUIDES.filter((guide) => guide.module === group).sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title)),
  })).filter((entry) => entry.guides.length > 0);
}

/** Getting started reads best in this order. */
const FIRST = [
  "getting-started-first-week",
  "getting-started-create-your-business",
  "getting-started-sign-in",
  "getting-started-home",
  "my-books-start",
  "my-books-record",
  "my-books-receipt-voice",
  "my-books-correct",
  "my-books-confirmation",
];
const order = (guide: HelpEntry) => {
  const index = FIRST.indexOf(guide.id);
  return index === -1 ? FIRST.length : index;
};

export function guide(id: string) {
  return GUIDES.find((entry) => entry.id === id) ?? null;
}
