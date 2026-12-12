import { describe, expect, it } from "vitest";
import { msToWaitForLagosMidnight } from "./test-support/clear-of-midnight.js";

describe("tests start clear of midnight in Lagos", () => {
  it("waits only in the last two minutes of the Lagos day, until 15 seconds after midnight", () => {
    // 23:00 UTC is midnight in Lagos.
    expect(msToWaitForLagosMidnight(Date.parse("2026-12-11T22:57:59.000Z"))).toBe(0);
    expect(msToWaitForLagosMidnight(Date.parse("2026-12-11T22:58:00.000Z"))).toBe(135_000);
    expect(msToWaitForLagosMidnight(Date.parse("2026-12-11T22:59:59.000Z"))).toBe(16_000);
    expect(msToWaitForLagosMidnight(Date.parse("2026-12-11T23:00:00.000Z"))).toBe(0);
    expect(msToWaitForLagosMidnight(Date.parse("2026-12-12T10:00:00.000Z"))).toBe(0);
    // Across a month and a year end.
    expect(msToWaitForLagosMidnight(Date.parse("2026-12-31T22:59:00.000Z"))).toBe(75_000);
  });
});
