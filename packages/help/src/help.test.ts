import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { HelpArticle } from "./article.js";
import { checkHelp, findWaiver } from "./check.js";
import { parseFrontMatter } from "./front-matter.js";
import { loadArticles } from "./load.js";
import { appRoutes, routeOfFile } from "./routes.js";

const ARTICLE = `---
id: sales-record
title: Record a sale
short: "Tap New sale, pick what they are buying, and tap Save sale."
module: sales
roles: [OWNER, MANAGER, CASHIER]
screens: [/app/sales/new]
asks:
  - how do I record a sale
  - how I go sell something, e no dey show
  - "where is quick sale: the button"
related: []
---
Open **Sales**, then tap **New sale**. Pick what the customer is buying, check the total and tap **Save sale**.
`;

const article = (id: string, screens: string[], file = `${id}.md`): HelpArticle => ({
  id,
  title: id,
  short: "Tap the button on the screen.",
  module: "sales",
  roles: "all",
  businessTypes: "all",
  screens,
  asks: ["a", "b", "c"],
  related: [],
  broad: false,
  body: "x".repeat(100),
  file,
});

describe("Help articles (ADR-095)", () => {
  it("reads the small YAML the articles use, and refuses anything else", () => {
    const { data, body } = parseFrontMatter(ARTICLE);
    expect(data).toMatchObject({ id: "sales-record", roles: ["OWNER", "MANAGER", "CASHIER"], screens: ["/app/sales/new"], related: [] });
    expect(data.asks).toEqual(["how do I record a sale", "how I go sell something, e no dey show", "where is quick sale: the button"]);
    expect(body).toMatch(/^Open \*\*Sales\*\*/);
    expect(() => parseFrontMatter("no header")).toThrow("--- block");
    expect(() => parseFrontMatter("---\nid sales\n---\n")).toThrow('line 2: expected "key: value"');
    expect(() => parseFrontMatter("---\n  - stray\n---\n")).toThrow("no key above it");
    expect(() => parseFrontMatter("---\nid: a\nid: b\n---\n")).toThrow("given twice");
  });

  it("loads valid articles and lists every problem in the others", async () => {
    const dir = await mkdtemp(join(tmpdir(), "help-"));
    await mkdir(join(dir, "sales"));
    await writeFile(join(dir, "sales", "record.md"), ARTICLE);
    await writeFile(join(dir, "README.md"), "Not an article.");
    await writeFile(join(dir, "bad.md"), "---\nid: Bad Id\ntitle: x\nmodule: shop\nroles: [KING]\nscreens: [sales]\nasks: [one]\n---\nShort.\n");
    const { articles, problems } = await loadArticles(dir);
    expect(articles.map((one) => [one.id, one.file, one.businessTypes])).toEqual([["sales-record", "sales/record.md", "all"]]);
    expect(problems.join("\n")).toMatch(/bad\.md: id use lower-case words/);
    for (const field of ["title", "short", "module", "roles", "screens", "asks"]) expect(problems.join("\n")).toContain(`bad.md: ${field}`);
  });

  it("finds the site's screens and the screen a changed file belongs to", async () => {
    const dir = await mkdtemp(join(tmpdir(), "routes-"));
    for (const folder of ["", "login", "app", "app/sales/new", "app/(group)/money", "app/customers/[id]"]) {
      await mkdir(join(dir, folder), { recursive: true });
      await writeFile(join(dir, folder, "page.tsx"), "");
    }
    await mkdir(join(dir, "app/parts"), { recursive: true });
    expect(await appRoutes(dir)).toEqual(["/", "/app", "/app/customers/[id]", "/app/money", "/app/sales/new", "/login"]);
    expect(routeOfFile("apps/web/src/app/app/sales/new/page.tsx")).toBe("/app/sales/new");
    expect(routeOfFile("apps/web/src/app/app/(group)/money/cash-card.tsx")).toBe("/app/money");
    expect(routeOfFile("apps/web/src/app/app/sales/new/page.test.tsx")).toBeNull();
    expect(routeOfFile("apps/web/src/components/button.tsx")).toBeNull();
  });

  it("needs every app screen explained, every screen and link real, and ids unique", () => {
    const problems = checkHelp({
      articles: [article("a", ["/app/sales", "/app/gone"]), { ...article("a", ["/login"], "a-again.md"), related: ["missing"] }],
      loadProblems: ["x.md: broken"],
      routes: ["/login", "/app/sales", "/app/money"],
      changedFiles: [],
      waiver: null,
    });
    expect(problems).toEqual([
      "x.md: broken",
      "a-again.md: id a is already used by a.md",
      "a.md: screen /app/gone does not exist",
      "a-again.md: related article missing does not exist",
      "/app/money has no help article. Add one under docs/help, or add the screen to an article's screens.",
    ]);
  });

  it("needs every My Books screen explained too, and not the public pages (ADR-127)", () => {
    const problems = checkHelp({
      articles: [{ ...article("books", ["/me"]), module: "my-books" }],
      loadProblems: [],
      routes: ["/", "/guide", "/me", "/me/spaces/[id]", "/media"],
      changedFiles: [],
      waiver: null,
    });
    expect(problems).toEqual(["/me/spaces/[id] has no help article. Add one under docs/help, or add the screen to an article's screens."]);
  });

  it("needs a changed screen's help changed too, unless a commit says why not", () => {
    const articles = [article("sales-record", ["/app/sales/new"], "sales/record.md"), article("money-cash", ["/app/money"], "money/cash.md")];
    const base = { articles, loadProblems: [], routes: ["/app/sales/new", "/app/money"], waiver: null };
    const changed = checkHelp({ ...base, changedFiles: ["apps/web/src/app/app/sales/new/page.tsx", "apps/api/src/main.ts"] });
    expect(changed).toEqual([expect.stringContaining("The /app/sales/new screen changed but its help did not: docs/help/sales/record.md")]);
    expect(checkHelp({ ...base, changedFiles: ["apps/web/src/app/app/sales/new/page.tsx", "docs/help/sales/record.md"] })).toEqual([]);
    expect(checkHelp({ ...base, changedFiles: ["apps/web/src/app/app/sales/new/page.tsx"], waiver: "only a spacing fix" })).toEqual([]);
    expect(findWaiver("Fix spacing\n\nHelp-unchanged: only a spacing fix\nCo-Authored-By: x")).toBe("only a spacing fix");
    expect(findWaiver("Help-unchanged:\nnothing")).toBeNull();
  });
});

describe("Bukzora's own help articles (ADR-095)", () => {
  it("are all valid, link to real articles and screens, and explain every app screen", async () => {
    const root = join(import.meta.dirname, "../../..");
    const { articles, problems } = await loadArticles(join(root, "docs/help"));
    const routes = await appRoutes(join(root, "apps/web/src/app"));
    expect(checkHelp({ articles, loadProblems: problems, routes, changedFiles: [], waiver: null })).toEqual([]);
    expect(articles.length).toBeGreaterThan(40);
  });
});
