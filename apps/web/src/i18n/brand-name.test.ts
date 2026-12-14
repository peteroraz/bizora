import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * ADR-104: Bizora is now called Bukzora. The old name must not come back anywhere people read it. Internal names
 * (cookies, storage keys, packages, notification kinds, infrastructure) keep "bizora" and are not checked here.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const OLD = /\bbizora\b/i;
const OLD_IN_CODE = /\bBizora\b/;

function files(dir: string, keep: (file: string) => boolean): string[] {
  return (readdirSync(path.join(root, dir), { recursive: true }) as string[])
    .map((file) => path.join(dir, file))
    .filter((file) => !file.includes("node_modules") && !file.includes(`${path.sep}.next${path.sep}`) && keep(file));
}

function strings(value: unknown, at: string, out: [string, string][]) {
  if (typeof value === "string") out.push([at, value]);
  else if (Array.isArray(value)) value.forEach((item, index) => strings(item, `${at}[${index}]`, out));
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) strings(item, at ? `${at}.${key}` : key, out);
  return out;
}

const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("ADR-104: the Bukzora name", () => {
  it("is used in every screen text of the app and the Admin portal", () => {
    const found = [...files("apps/web/messages", (f) => f.endsWith(".json")), ...files("apps/admin/messages", (f) => f.endsWith(".json"))]
      .flatMap((file) => strings(JSON.parse(read(file)), "", []).filter(([, text]) => OLD.test(text)).map(([key]) => `${file}: ${key}`));
    expect(found).toEqual([]);
  });

  it("is used in every help article, its questions and its file name", () => {
    const found = files("docs/help", (f) => f.endsWith(".md")).filter((file) => OLD.test(file) || OLD.test(read(file)));
    expect(found).toEqual([]);
  });

  it("is what the phone shows for the installed app and the offline page", () => {
    expect(JSON.parse(read("apps/web/public/manifest.webmanifest"))).toMatchObject({ name: "Bukzora", short_name: "Bukzora" });
    expect(read("apps/web/public/sw.js")).not.toMatch(OLD_IN_CODE);
  });

  it("is used in the text the API, the screens and the shared packages write", () => {
    const source = (f: string) => /\.(ts|tsx)$/.test(f) && !/\.(test|e2e)\.tsx?$/.test(f);
    // Zora still understands the old name in questions, so that file names it on purpose.
    const allowed = new Set([path.join("packages", "help", "src", "words.ts")]);
    const found = ["apps/api/src", "apps/web/src", "apps/admin/src", ...readdirSync(path.join(root, "packages")).map((p) => `packages/${p}/src`)]
      .flatMap((dir) => {
        try {
          return files(dir, source);
        } catch {
          return [];
        }
      })
      .filter((file) => !allowed.has(file) && OLD_IN_CODE.test(read(file)));
    expect(found).toEqual([]);
  });
});
