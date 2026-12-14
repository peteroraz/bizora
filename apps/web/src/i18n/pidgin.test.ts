import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import pcm from "../../messages/pcm.json";

/**
 * Bukzora's Pidgin (ADR-101, docs/i18n/pidgin.md). Every phrase must keep the English one's {placeholders}, plurals and
 * tags, or a screen would show a wrong name or number. What customers or the law read stays English.
 */

/** Parts of the app that stay English: what customers see, legal text, Bukzora's public pages and guides. */
const ENGLISH_ONLY = ["brand", "footer", "public", "legal", "publicShop", "receipt", "statement", "terms", "storefront", "share", "guide"];

/** Every phrase as [dotted key, text]. Lists (only in the English-only legal pages) count as one phrase per item. */
function leaves(tree: unknown, prefix = ""): [string, string][] {
  if (typeof tree === "string") return [[prefix.slice(0, -1), tree]];
  if (Array.isArray(tree)) return tree.flatMap((item, index) => leaves(item, `${prefix}${index}.`));
  if (tree && typeof tree === "object") return Object.entries(tree).flatMap(([key, value]) => leaves(value, `${prefix}${key}.`));
  return [];
}

/** The shape of a message: each argument with its kind, plural and select options, and tags, in a stable order. */
function shape(elements: MessageFormatElement[]): string[] {
  const out: string[] = [];
  for (const element of elements) {
    if (element.type === TYPE.argument) out.push(`arg:${element.value}`);
    else if (element.type === TYPE.number || element.type === TYPE.date || element.type === TYPE.time) out.push(`${element.type}:${element.value}`);
    else if (element.type === TYPE.plural || element.type === TYPE.select) {
      out.push(`${element.type === TYPE.plural ? "plural" : "select"}:${element.value}:${Object.keys(element.options).sort().join("|")}`);
      for (const key of Object.keys(element.options).sort()) out.push(...shape(element.options[key]!.value).map((part) => `${key}>${part}`));
    } else if (element.type === TYPE.tag) {
      out.push(`tag:${element.value}`);
      out.push(...shape(element.children));
    }
  }
  return out.sort();
}

const english = new Map(leaves(en));
const pidgin = leaves(pcm);

describe("Pidgin", () => {
  it("only translates phrases that exist in English", () => {
    expect(pidgin.filter(([key]) => !english.has(key)).map(([key]) => key)).toEqual([]);
  });

  it("keeps every placeholder, plural and tag of the English phrase", () => {
    const wrong = pidgin.filter(([key, value]) => {
      try {
        return JSON.stringify(shape(parse(value))) !== JSON.stringify(shape(parse(english.get(key) ?? "")));
      } catch {
        return true;
      }
    });
    expect(wrong.map(([key]) => key)).toEqual([]);
  });

  it("leaves what customers and the law read in English", () => {
    expect(pidgin.filter(([key]) => ENGLISH_ONLY.includes(key.split(".")[0] ?? "")).map(([key]) => key)).toEqual([]);
  });

  it("keeps short labels short enough for small phones", () => {
    // A button or label of up to 22 letters in English may grow, but not past 26 letters or 1.7 times its length.
    const long = pidgin.filter(([key, value]) => {
      const source = english.get(key) ?? "";
      return source.length <= 22 && value.length > Math.max(26, source.length * 1.7);
    });
    expect(long.map(([key]) => key)).toEqual([]);
  });

  it("has no empty phrases", () => {
    expect(pidgin.filter(([, value]) => value.trim() === "").map(([key]) => key)).toEqual([]);
  });
});
