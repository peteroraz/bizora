import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { helpArticleMetaSchema, type HelpArticle } from "./article.js";
import { parseFrontMatter } from "./front-matter.js";

async function markdownFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => (entry.isDirectory() ? markdownFiles(join(dir, entry.name)) : Promise.resolve(entry.name.endsWith(".md") && entry.name !== "README.md" ? [join(dir, entry.name)] : []))),
  );
  return nested.flat().sort();
}

/** Every article under dir. Problems are collected rather than thrown, so the check can list them all at once. */
export async function loadArticles(dir: string, root = dir): Promise<{ articles: HelpArticle[]; problems: string[] }> {
  const articles: HelpArticle[] = [];
  const problems: string[] = [];
  for (const path of await markdownFiles(dir)) {
    const file = relative(root, path);
    try {
      const { data, body } = parseFrontMatter(await readFile(path, "utf8"));
      const parsed = helpArticleMetaSchema.safeParse(data);
      if (!parsed.success) {
        problems.push(...parsed.error.issues.map((issue) => `${file}: ${issue.path.join(".") || "article"} ${issue.message}`));
        continue;
      }
      if (body.length < 80) problems.push(`${file}: the article has almost no text`);
      articles.push({ ...parsed.data, body, file });
    } catch (error) {
      problems.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { articles, problems };
}
