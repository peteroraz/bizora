import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HelpMarkdown, listTree } from "./help-markdown";

describe("Help articles drawn in the app (ADR-096)", () => {
  it("nests a list under the item above it, and carries on wrapped lines", () => {
    const tree = listTree(["1. Open **Sales**.", "2. Under **Paid with**, choose:", "   - **Cash**;", "   - **Split**, when", "     they paid two ways.", "3. Tap **Record sale**."]);
    expect(tree.map((item) => [item.ordered, item.text, item.children.map((child) => child.text)])).toEqual([
      [true, "Open **Sales**.", []],
      [true, "Under **Paid with**, choose:", ["**Cash**;", "**Split**, when they paid two ways."]],
      [true, "Tap **Record sale**.", []],
    ]);
  });

  it("draws headings, lists, tables and bold text, and never puts article text in as HTML", () => {
    const html = renderToStaticMarkup(
      <HelpMarkdown markdown={"Intro with **bold**.\n\n## Steps\n\n1. One\n   - inner\n2. Two\n\n| Role | Does |\n|---|---|\n| **Owner** | All |\n\nA <script>alert(1)</script> line."} />,
    );
    expect(html).toContain("<p>Intro with <strong>bold</strong>.</p>");
    expect(html).toContain("<h4");
    expect(html).toContain("Steps</h4>");
    expect(html).toMatch(/<ol[^>]*><li>One<div[^>]*><ul[^>]*><li>inner<\/li><\/ul><\/div><\/li><li>Two<\/li><\/ol>/);
    expect(html).toContain("<td");
    expect(html).toContain("<strong>Owner</strong>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });
});
