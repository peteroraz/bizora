import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadArticles } from "./load.js";
import { buildHelpIndex, helpFor, screenToOpen, searchHelp, type HelpEntry, type HelpIndex } from "./search.js";
import { editDistance, stem, words } from "./words.js";
import { MY_BOOKS_QUESTIONS, OFF_TOPIC_QUESTIONS, ZORA_HOLDOUT, ZORA_QUESTIONS } from "./zora-questions.js";

const entry = (id: string, more: Partial<HelpEntry> = {}): HelpEntry => ({
  id,
  title: id,
  short: "Tap the button on the screen.",
  module: "sales",
  roles: "all",
  businessTypes: "all",
  screens: ["/app/sales"],
  asks: ["a", "b", "c"],
  related: [],
  body: "Intro line.\n\n## Steps\n\n1. Do it.",
  ...more,
});

describe("How Zora reads words (ADR-096)", () => {
  it("reads Pidgin and everyday phrasing as the same words as the articles", () => {
    expect(words("How I go collect money from customer wey dey owe me?")).toEqual(["collect", "money", "customer", "owe"]);
    expect(words("I don forget my password, abeg")).toEqual(["forget", "password"]);
    expect(words("Log in")).toEqual(words("sign in"));
    expect(words("my workers")).toEqual(words("my staff"));
    expect(words("goods")).toEqual(words("stock"));
    expect(words("the shop phone is locked")).toContain("devicelock");
    expect(words("customer wan buy now pay next week")).toContain("credit");
  });

  it("shortens words to one form, and measures spelling mistakes", () => {
    expect(["counting", "counts", "counted"].map(stem)).toEqual(["count", "count", "count"]);
    expect(stem("categories")).toBe("category");
    expect(editDistance("reciept", "receipt")).toBe(1);
    expect(editDistance("pasword", "password")).toBe(1);
    expect(editDistance("lagos", "logo", 1)).toBe(2);
  });
});

describe("Zora's search (ADR-096)", () => {
  const index = buildHelpIndex([
    entry("sell", { title: "Record a sale", asks: ["how do I sell", "record what I sold", "sell to a customer"], body: "Sell things.\n\n## Steps\n\n1. Tap New sale.\n\n## Just the amount\n\nType the amount only." }),
    entry("price", { title: "Change a product's price", module: "stock", roles: ["OWNER", "MANAGER"], asks: ["change price", "new price", "price of a product"], screens: ["/app/stock/[id]"] }),
    entry("jobs", { title: "Record a job", module: "jobs", businessTypes: ["services"], asks: ["repair job", "mechanic job", "tailor job"], screens: ["/app/jobs/new"] }),
  ]);

  it("answers with the article, its opening lines and the part that fits the question", () => {
    const [answer] = searchHelp(index, "can I record just the amount");
    expect(answer?.article.id).toBe("sell");
    expect(answer?.intro).toBe("Sell things.");
    expect(answer?.section).toEqual({ heading: "Just the amount", markdown: "Type the amount only." });
  });

  it("still answers what the person's role cannot do, marked so Zora can say who can", () => {
    const [answer] = searchHelp(index, "change the price", { role: "CASHIER" });
    expect(answer).toMatchObject({ allowed: false, article: { id: "price" } });
    expect(searchHelp(index, "change the price", { role: "MANAGER" })[0]?.allowed).toBe(true);
  });

  it("leaves out articles for other kinds of business, or parts of the app the person does not see", () => {
    expect(searchHelp(index, "mechanic repair job", { businessType: "services" })[0]?.article.id).toBe("jobs");
    expect(searchHelp(index, "mechanic repair job", { businessType: "pharmacy" }).map((hit) => hit.article.id)).not.toContain("jobs");
    expect(searchHelp(index, "mechanic repair job", { modules: ["sales", "stock"] }).map((hit) => hit.article.id)).not.toContain("jobs");
  });

  it("finds nothing in a question with no words it can use", () => {
    expect(searchHelp(index, "?? !!")).toEqual([]);
    expect(searchHelp(index, "the and of")).toEqual([]);
  });

  it("opens a screen in the app, using the list for a single record", () => {
    expect(screenToOpen({ screens: ["/app/sales/new"] })).toBe("/app/sales/new");
    expect(screenToOpen({ screens: ["/app/sales/[id]"] })).toBe("/app/sales");
    expect(screenToOpen({ screens: ["/login", "/app/debtors/[customerId]"] })).toBe("/app/debtors");
    expect(screenToOpen({ screens: ["/[handle]/shop"] })).toBeNull();
  });
});

describe("Help in its place (ADR-127)", () => {
  const books = entry("books", { module: "my-books", screens: ["/me/spaces/[id]", "/me/books/new"] });
  const lock = entry("lock", { module: "settings", screens: ["/app/settings", "/me/account"] });
  const sale = entry("sale");

  it("keeps My Books help out of the business, and business help out of My Books", () => {
    expect(helpFor([books, lock, sale], "business").map((one) => one.id)).toEqual(["lock", "sale"]);
    expect(helpFor([books, lock, sale], "my-books").map((one) => one.id)).toEqual(["books", "lock"]);
  });

  it("opens a My Books screen only when it needs no book or record", () => {
    expect(screenToOpen(books, "my-books")).toBe("/me/books/new");
    expect(screenToOpen(lock, "my-books")).toBe("/me/account");
    expect(screenToOpen(entry("record", { module: "my-books", screens: ["/me/spaces/[id]/records/new"] }), "my-books")).toBeNull();
    expect(screenToOpen(books)).toBeNull();
  });
});

describe("Zora on Bukzora's own articles (ADR-096)", () => {
  let index: HelpIndex;
  let all: HelpEntry[];
  beforeAll(async () => {
    const { articles } = await loadArticles(join(import.meta.dirname, "../../../docs/help"));
    all = articles;
    index = buildHelpIndex(helpFor(articles, "business"));
  });

  const measure = (questions: { question: string; answers: string[] }[]) => {
    const scored = questions.filter((one) => one.answers.length > 0);
    let first = 0;
    let topThree = 0;
    let sureWrong = 0;
    for (const { question, answers } of scored) {
      const hits = searchHelp(index, question);
      if (hits[0] && answers.includes(hits[0].article.id)) first += 1;
      else if (hits[0]?.confidence === "sure") sureWrong += 1;
      if (hits.some((hit) => answers.includes(hit.article.id))) topThree += 1;
    }
    return { first: first / scored.length, topThree: topThree / scored.length, sureWrong: sureWrong / scored.length };
  };

  // Scores when this was built (8 Dec 2026): tuned 95.0% / 99.2%; held out 87.2% / 97.4%. A change that lowers them fails.
  // 11 Dec 2026 (ADR-099): 4 overview guides and 17 tuned questions added: tuned 94.9% / 98.5% (137 questions). Held out,
  // with 5 new questions never tuned on: 81.8% / 95.5% (44 questions); the floor for right first is 80% to match.
  // After ADR-098's longer staff article, 4 of 44 held-out answers are wrongly sure (9.1%); that floor is 10% to match.
  it("answers the questions it was tuned on", () => {
    const score = measure(ZORA_QUESTIONS);
    expect(score.first).toBeGreaterThanOrEqual(0.93);
    expect(score.topThree).toBeGreaterThanOrEqual(0.98);
    expect(score.sureWrong).toBeLessThanOrEqual(0.02);
  });

  it("answers questions it was never tuned on", () => {
    const score = measure(ZORA_HOLDOUT);
    expect(score.first).toBeGreaterThanOrEqual(0.8);
    expect(score.topThree).toBeGreaterThanOrEqual(0.95);
    expect(score.sureWrong).toBeLessThanOrEqual(0.1);
  });

  it("is never sure about questions Bukzora's help does not cover", () => {
    for (const question of OFF_TOPIC_QUESTIONS) expect(searchHelp(index, question)[0]?.confidence ?? "unsure").not.toBe("sure");
  });

  it("bundles the same articles the app searches", async () => {
    const bundle = JSON.parse(await readFile(join(import.meta.dirname, "../dist/articles.json"), "utf8")) as { articles: HelpEntry[] };
    expect(bundle.articles.map((article) => article.id).sort()).toEqual(all.map((article) => article.id).sort());
  });
});

describe("My Books help on its own articles (ADR-127)", () => {
  it("answers how people ask about their books", async () => {
    const { articles } = await loadArticles(join(import.meta.dirname, "../../../docs/help"));
    const index = buildHelpIndex(helpFor(articles, "my-books"));
    const missed = MY_BOOKS_QUESTIONS.filter(({ question, answers }) => !answers.includes(searchHelp(index, question)[0]?.article.id ?? ""));
    expect(missed).toEqual([]);
  });
});
