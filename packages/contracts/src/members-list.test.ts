import { describe, expect, it } from "vitest";
import { parseMemberList } from "./groups.js";
import { normalizePhoneToE164 } from "./phone.js";

// Pasting a group's member list (ADR-132): read what is there, report what isn't right, never guess.
describe("parseMemberList", () => {
  const read = (text: string) => parseMemberList(text, "NG", normalizePhoneToE164);

  it("reads a numbered WhatsApp list with phones in any order", () => {
    const { members, problems } = read("1. Ada Obi 0803 123 4567\n2) 0805-222-3344 Musa Bello\n• Ijeoma Okeke\n[28/12/2026, 09:14] Kunle Ade: +234 803 765 4321\n\n");
    expect(problems).toEqual([]);
    expect(members).toEqual([
      { line: 1, name: "Ada Obi", phone: "+2348031234567" },
      { line: 2, name: "Musa Bello", phone: "+2348052223344" },
      { line: 3, name: "Ijeoma Okeke", phone: null },
      expect.objectContaining({ line: 4, phone: "+2348037654321" }),
    ]);
  });

  it("reports a short or wrong phone and a line with no name, with their line numbers", () => {
    const { members, problems } = read("Kunle 0803\n0803 123 4567\nAda Obi 0803 123 4567");
    expect(members).toEqual([{ line: 3, name: "Ada Obi", phone: "+2348031234567" }]);
    expect(problems.map((problem) => [problem.line, problem.problem])).toEqual([
      [1, "bad_phone"],
      [2, "no_name"],
    ]);
  });

  it("reports the same member twice in one list, whatever the case and spacing", () => {
    const { members, problems } = read("Ada Obi 0803 123 4567\nada  obi 08031234567\nAda Obi\nAda Obi");
    expect(members.map((member) => member.line)).toEqual([1, 3]);
    expect(problems.map((problem) => [problem.line, problem.problem])).toEqual([
      [2, "duplicate"],
      [4, "duplicate"],
    ]);
  });
});
