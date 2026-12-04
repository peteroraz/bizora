import { describe, expect, it } from "vitest";
import { planNoticeValues } from "./notifications.js";

describe("plan notice words (ADR-088, ADR-089)", () => {
  it("passes the plan, request number, end date and 'when' as text, and nothing else", () => {
    expect(planNoticeValues({ plan: "Growth", reference: "R-12", endsOn: "4 Jan 2027", when: "in 3 days", days: 3, summary: "x", amountMinor: "1500000" })).toEqual({
      plan: "Growth",
      reference: "R-12",
      endsOn: "4 Jan 2027",
      when: "in 3 days",
    });
    expect(planNoticeValues(null)).toEqual({});
    expect(planNoticeValues({ plan: "x".repeat(200) }).plan).toHaveLength(120);
  });
});
