import { Fragment, type ReactNode } from "react";

/**
 * Draws a help article's Markdown as React elements (ADR-096): paragraphs, "## " headings, numbered and bulleted
 * lists with nesting, tables, code blocks, **bold** and `code`. Text is never put in as HTML, so nothing in an article
 * can run as a script.
 */

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let n = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > last) out.push(text.slice(last, match.index));
    if (match[1] !== undefined) out.push(<strong key={`${key}-b${n}`}>{inline(match[1], `${key}-b${n}`)}</strong>);
    else out.push(<code key={`${key}-c${n}`} className="rounded bg-muted px-1 text-[0.9em]">{match[2]}</code>);
    last = match.index + match[0].length;
    n += 1;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Item = { ordered: boolean; text: string; children: Item[] };

const LIST = /^(\s*)(-|\d+\.)\s+(.*)$/;

/** Turns indented "- " and "1. " lines into a tree; a deeper indent is a list inside the item above. */
export function listTree(lines: string[]) {
  const root: Item[] = [];
  const stack: { indent: number; items: Item[] }[] = [{ indent: -1, items: root }];
  for (const line of lines) {
    const match = LIST.exec(line);
    if (!match) {
      // A line without a marker carries on the last item.
      const last = stack[stack.length - 1]?.items.at(-1) ?? stack[stack.length - 2]?.items.at(-1);
      if (last) last.text += ` ${line.trim()}`;
      continue;
    }
    const indent = match[1]?.length ?? 0;
    while (stack.length > 1 && (stack[stack.length - 1]?.indent ?? -1) >= indent) stack.pop();
    const item: Item = { ordered: /\d/.test(match[2] ?? ""), text: match[3] ?? "", children: [] };
    stack[stack.length - 1]?.items.push(item);
    stack.push({ indent, items: item.children });
  }
  return root;
}

function List({ items, keyPrefix }: { items: Item[]; keyPrefix: string }) {
  if (items.length === 0) return null;
  const ordered = items[0]?.ordered ?? false;
  const Tag = ordered ? "ol" : "ul";
  return (
    <Tag className={`${ordered ? "list-decimal" : "list-disc"} space-y-1 pl-5`}>
      {items.map((item, index) => (
        <li key={`${keyPrefix}-${index}`}>
          {inline(item.text, `${keyPrefix}-${index}`)}
          {item.children.length > 0 ? (
            <div className="mt-1">
              <List items={item.children} keyPrefix={`${keyPrefix}-${index}`} />
            </div>
          ) : null}
        </li>
      ))}
    </Tag>
  );
}

function Table({ lines, keyPrefix }: { lines: string[]; keyPrefix: string }) {
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((cell) => cell.trim());
  const [head = "", , ...rows] = lines;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            {cells(head).map((cell, index) => (
              <th key={`${keyPrefix}-h${index}`} className="border-b border-border px-2 py-1 text-left font-medium">
                {inline(cell, `${keyPrefix}-h${index}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={`${keyPrefix}-r${rowIndex}`}>
              {cells(row).map((cell, index) => (
                <td key={`${keyPrefix}-r${rowIndex}-${index}`} className="border-b border-border px-2 py-1 align-top">
                  {inline(cell, `${keyPrefix}-r${rowIndex}-${index}`)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function HelpMarkdown({ markdown, headingLevel = 4 }: { markdown: string; headingLevel?: 3 | 4 }) {
  const blocks: ReactNode[] = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let index = 0;
  const Heading = headingLevel === 3 ? "h3" : "h4";
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const key = `b${index}`;
    if (line.trim() === "") {
      index += 1;
      continue;
    }
    if (line.startsWith("```")) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? "").startsWith("```")) code.push(lines[index++] ?? "");
      index += 1;
      blocks.push(
        <pre key={key} className="overflow-x-auto rounded-control bg-muted p-3 text-xs">
          <code>{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }
    if (/^#{2,3} /.test(line)) {
      blocks.push(
        <Heading key={key} className="pt-2 font-semibold">
          {inline(line.replace(/^#{2,3} /, ""), key)}
        </Heading>,
      );
      index += 1;
      continue;
    }
    if (line.trim().startsWith("|")) {
      const table: string[] = [];
      while (index < lines.length && (lines[index] ?? "").trim().startsWith("|")) table.push(lines[index++] ?? "");
      blocks.push(<Table key={key} lines={table} keyPrefix={key} />);
      continue;
    }
    if (LIST.test(line)) {
      const list: string[] = [];
      while (index < lines.length && (lines[index] ?? "").trim() !== "" && !(lines[index] ?? "").startsWith("```")) {
        const next = lines[index] ?? "";
        // A list ends at a line that is neither an item nor indented under one.
        if (!LIST.test(next) && !/^\s+\S/.test(next)) break;
        list.push(next);
        index += 1;
      }
      blocks.push(<List key={key} items={listTree(list)} keyPrefix={key} />);
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length && (lines[index] ?? "").trim() !== "" && !LIST.test(lines[index] ?? "") && !/^#{2,3} /.test(lines[index] ?? "") && !(lines[index] ?? "").trim().startsWith("|")) {
      paragraph.push((lines[index] ?? "").trim());
      index += 1;
    }
    blocks.push(<p key={key}>{inline(paragraph.join(" "), key)}</p>);
  }
  return <Fragment>{blocks.length ? <div className="space-y-2 text-sm leading-relaxed">{blocks}</div> : null}</Fragment>;
}
