import type { HelpArticle } from "./article.js";
import { routeOfFile } from "./routes.js";

/**
 * Screens that need no article, with the reason. Everything else under /app, and under /me for My Books (ADR-127),
 * must be explained by at least one article, so a new screen cannot ship without help (ADR-095).
 */
export const ROUTES_WITHOUT_HELP: Record<string, string> = {};

/** The business app and My Books; the public pages are explained by the pages themselves. */
const needsHelp = (route: string) => /^\/(app|me)(\/|$)/.test(route);

/** Where the articles live, from the repository root. */
export const HELP_DIR = "docs/help";

export type HelpCheckInput = {
  articles: HelpArticle[];
  /** Problems found while reading the articles. */
  loadProblems: string[];
  routes: string[];
  /** Files changed on this branch, from the repository root; empty when not checking a change. */
  changedFiles: string[];
  /** Set when a commit on the branch says why the help needs no change ("Help-unchanged: …"). */
  waiver: string | null;
};

/** Everything wrong with the help, as sentences; empty when all is well. */
export function checkHelp({ articles, loadProblems, routes, changedFiles, waiver }: HelpCheckInput): string[] {
  const problems = [...loadProblems];
  const known = new Set(routes);
  const ids = new Map<string, string>();
  for (const article of articles) {
    const other = ids.get(article.id);
    if (other) problems.push(`${article.file}: id ${article.id} is already used by ${other}`);
    ids.set(article.id, article.file);
  }
  for (const article of articles) {
    for (const screen of article.screens) if (!known.has(screen)) problems.push(`${article.file}: screen ${screen} does not exist`);
    for (const id of article.related) if (!ids.has(id)) problems.push(`${article.file}: related article ${id} does not exist`);
  }

  const covered = new Set(articles.flatMap((article) => article.screens));
  for (const route of routes) {
    if (needsHelp(route) && !covered.has(route) && !(route in ROUTES_WITHOUT_HELP)) {
      problems.push(`${route} has no help article. Add one under ${HELP_DIR}, or add the screen to an article's screens.`);
    }
  }

  if (!waiver) {
    const changedArticles = new Set(changedFiles.filter((file) => file.startsWith(`${HELP_DIR}/`)).map((file) => file.slice(HELP_DIR.length + 1)));
    const changedRoutes = new Set(changedFiles.map((file) => routeOfFile(file)).filter((route): route is string => route !== null));
    for (const route of [...changedRoutes].sort()) {
      const explaining = articles.filter((article) => article.screens.includes(route));
      if (explaining.length === 0 || explaining.some((article) => changedArticles.has(article.file))) continue;
      problems.push(
        `The ${route} screen changed but its help did not: ${explaining.map((article) => `${HELP_DIR}/${article.file}`).join(", ")}. ` +
          `Update it, or if nothing a trader sees or does changed, add a line "Help-unchanged: <why>" to a commit message.`,
      );
    }
  }
  return problems;
}

/** The reason given in a commit message for leaving help unchanged, or null. */
export function findWaiver(commitMessages: string): string | null {
  const match = /^Help-unchanged:[ \t]*(\S.{2,})$/m.exec(commitMessages);
  return match?.[1]?.trim() ?? null;
}
