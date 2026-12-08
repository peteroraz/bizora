/**
 * The small part of YAML that help articles use between "---" lines (ADR-095): `key: value`, `key: [a, b]`, and a
 * key followed by "  - item" lines. Anything else is refused, so a typo fails the check instead of being misread.
 */
export type FrontMatter = Record<string, string | string[]>;

const unquote = (value: string) => {
  const trimmed = value.trim();
  return /^(["']).*\1$/.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
};

export function parseFrontMatter(text: string): { data: FrontMatter; body: string } {
  const normalized = text.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(normalized);
  if (!match) throw new Error("must start with a --- block");
  const [, head = "", body = ""] = match;
  const data: FrontMatter = {};
  let list: string[] | null = null;
  head.split("\n").forEach((line, index) => {
    const where = `line ${index + 2}`;
    if (line.trim() === "" || line.trimStart().startsWith("#")) return;
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item) {
      if (!list) throw new Error(`${where}: a "- " item with no key above it`);
      list.push(unquote(item[1] ?? ""));
      return;
    }
    const pair = /^([A-Za-z][A-Za-z0-9]*):(?:\s+(.*))?$/.exec(line);
    if (!pair) throw new Error(`${where}: expected "key: value"`);
    const key = pair[1] ?? "";
    const value = (pair[2] ?? "").trim();
    if (key in data) throw new Error(`${where}: ${key} is given twice`);
    if (value === "") {
      list = [];
      data[key] = list;
    } else if (value.startsWith("[")) {
      if (!value.endsWith("]")) throw new Error(`${where}: a [list] must end with ]`);
      const inner = value.slice(1, -1).trim();
      data[key] = inner === "" ? [] : inner.split(",").map(unquote);
      list = null;
    } else {
      data[key] = unquote(value);
      list = null;
    }
  });
  return { data, body: body.trim() };
}
