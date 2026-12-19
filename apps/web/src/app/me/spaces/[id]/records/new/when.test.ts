import { describe, expect, it } from "vitest";
import { nowLocal, whenFrom } from "./when";

describe("when a reading happened (ADR-116)", () => {
  const at = new Date(2026, 11, 19, 23, 35);
  const today = nowLocal(at).slice(0, 10);

  it("uses the day and time read, and the phone's time when only the day was read", () => {
    expect(whenFrom("2026-12-16", "14:05", at)).toEqual({ when: "2026-12-16T14:05", capped: false });
    expect(whenFrom(today, null, at)).toEqual({ when: `${today}T23:35`, capped: false });
    expect(whenFrom(null, null, at)).toEqual({ when: `${today}T23:35`, capped: false });
  });

  it("never fills a moment later than now: it becomes now, marked to check", () => {
    // The book's "today" can be the phone's tomorrow around midnight, when the book's time zone is ahead.
    expect(whenFrom("2026-12-20", null, at)).toEqual({ when: `${today}T23:35`, capped: true });
    expect(whenFrom(today, "23:50", at)).toEqual({ when: `${today}T23:35`, capped: true });
  });
});
