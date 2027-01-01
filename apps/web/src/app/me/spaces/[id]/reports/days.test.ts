import { afterEach, describe, expect, it, vi } from "vitest";
import { bounds, today } from "./days";

describe("My Books report days", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts today in the book's time zone, not the phone's (10 past midnight on New Year in Lagos)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-31T23:10:00Z"));
    expect(today("Africa/Lagos")).toBe("2027-01-01");
    expect(today("UTC")).toBe("2026-12-31");
    expect(bounds("month", today("Africa/Lagos"))).toEqual({ from: "2027-01-01", to: "2027-01-31" });
    expect(bounds("year", today("Africa/Lagos"))).toEqual({ from: "2027-01-01", to: "2027-12-31" });
  });

  it("falls back to Lagos for a time zone it doesn't know", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-31T23:10:00Z"));
    expect(today("Not/AZone")).toBe("2027-01-01");
    expect(today()).toBe("2027-01-01");
  });
});
