import { describe, expect, it } from "vitest";
import { RowStream } from "./row-stream.js";

describe("Reading rows while the answer is written (ADR-119)", () => {
  it("returns each row once, as soon as it is complete, however the text is cut", () => {
    const answer = JSON.stringify({ rows: [{ product: "Peak {Milk}", note: 'said "two" \\ [tins]' }, { product: "Rice", quantity: "3" }, { product: "Oil" }], warnings: ["Row 2: {unsure}"], transcript: "" });
    for (let size = 1; size <= answer.length; size += 7) {
      const stream = new RowStream();
      const seen: unknown[] = [];
      for (let end = size; end < answer.length + size; end += size) seen.push(...stream.feed(answer.slice(0, Math.min(end, answer.length))));
      expect(seen).toEqual(JSON.parse(answer).rows);
    }
  });

  it("finds rows that are not first, ignores warnings after them, and skips a row that does not parse", () => {
    const stream = new RowStream();
    expect(stream.feed('{"warnings":[],"rows":[{"a":1},{"b":tw')).toEqual([{ a: 1 }]);
    expect(stream.feed('{"warnings":[],"rows":[{"a":1},{"b":two}],"warnings":[{"x":1}]}')).toEqual([]);
    expect(stream.feed('{"warnings":[],"rows":[{"a":1},{"b":two}],"warnings":[{"x":1}]} {"rows":[{"c":3}]}')).toEqual([]);
  });

  it("returns nothing until the rows begin", () => {
    const stream = new RowStream();
    expect(stream.feed('{"ro')).toEqual([]);
    expect(stream.feed('{"rows": [ {"a":"1"} ')).toEqual([{ a: "1" }]);
  });
});
