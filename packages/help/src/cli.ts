/**
 * pnpm help:check (ADR-095). Run from the repository root:
 * - every help article is valid and every screen under /app has one;
 * - with HELP_BASE set (CI sets it to the pull request's base), a screen changed on this branch must have its help
 *   changed too, unless a commit says "Help-unchanged: <why>".
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { HELP_DIR, checkHelp, findWaiver } from "./check.js";
import { loadArticles } from "./load.js";
import { appRoutes } from "./routes.js";

const root = process.env.HELP_ROOT ?? join(process.cwd(), "../..");
const base = process.env.HELP_BASE;
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

const { articles, problems: loadProblems } = await loadArticles(join(root, HELP_DIR));
const routes = await appRoutes(join(root, "apps/web/src/app"));
const changedFiles = base ? git("diff", "--name-only", `${base}...HEAD`).split("\n").filter(Boolean) : [];
const waiver = base ? findWaiver(git("log", "--format=%B", `${base}..HEAD`)) : null;

const problems = checkHelp({ articles, loadProblems, routes, changedFiles, waiver });
if (problems.length) {
  console.error(`Help check: ${problems.length} problem${problems.length === 1 ? "" : "s"}\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  process.exit(1);
}
const personal = routes.filter((route) => route === "/me" || route.startsWith("/me/")).length;
console.log(`Help check: ${articles.length} articles cover ${routes.filter((route) => route.startsWith("/app")).length} business screens and ${personal} My Books and group screens.${waiver ? ` Help unchanged on this branch: ${waiver}` : ""}`);
