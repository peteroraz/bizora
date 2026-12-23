import { describe, expect, it } from "vitest";
import { creditMonth, creditsView, readNanos } from "./ai-credits.service.js";

const FLASH_LITE = { input: "0.25", audio: "0.50", output: "1.50" };

describe("AI credits (ADR-120)", () => {
  it("prices a read from its tokens, sound apart from text, rounded up to the nanodollar", () => {
    // A short voice sale: 1,750 text tokens and 320 of sound sent, 150 back = $0.0008225.
    expect(readNanos({ tokensIn: 2070, audioIn: 320, tokensOut: 150 }, FLASH_LITE)).toBe(822_500n);
    // Without a count of sound, it is all priced as text.
    expect(readNanos({ tokensIn: 2070, tokensOut: 150 }, FLASH_LITE)).toBe(742_500n);
    expect(readNanos({ tokensIn: 1, tokensOut: 0 }, FLASH_LITE)).toBe(250n);
    expect(readNanos({ tokensIn: 0, tokensOut: 0 }, FLASH_LITE)).toBe(0n);
    // More sound than tokens sent is never believed.
    expect(readNanos({ tokensIn: 100, audioIn: 900, tokensOut: 0 }, FLASH_LITE)).toBe(50_000n);
  });

  it("shows whole credits: used rounded up, left rounded down, low at 80% and out at none", () => {
    expect(creditsView(200, 0n, "2027-01-01")).toEqual({ allowance: 200, used: 0, left: 200, resetsOn: "2027-01-01", state: "ok" });
    expect(creditsView(200, 822_500n, "2027-01-01")).toMatchObject({ used: 1, left: 199, state: "ok" });
    expect(creditsView(200, 160_000_000n, "2027-01-01")).toMatchObject({ used: 160, left: 40, state: "low" });
    expect(creditsView(200, 199_500_000n, "2027-01-01")).toMatchObject({ used: 200, left: 0, state: "low" });
    expect(creditsView(200, 203_000_000n, "2027-01-01")).toMatchObject({ used: 203, left: 0, state: "out" });
    expect(creditsView(0, 0n, "2027-01-01")).toMatchObject({ left: 0, state: "out" });
  });

  it("counts the month on the business's own calendar, and renews on the 1st", () => {
    // 23:30 on 31 December in Lagos is still December there, though it is 1 January in some places.
    const lateLagos = new Date("2026-12-31T22:30:00Z");
    expect(creditMonth("Africa/Lagos", lateLagos)).toEqual({ month: "2026-12-01", resetsOn: "2027-01-01" });
    expect(creditMonth("Pacific/Kiritimati", lateLagos)).toEqual({ month: "2027-01-01", resetsOn: "2027-02-01" });
    expect(creditMonth("Africa/Lagos", new Date("2026-02-10T12:00:00Z"))).toEqual({ month: "2026-02-01", resetsOn: "2026-03-01" });
  });
});
