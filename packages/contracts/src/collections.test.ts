import { describe, expect, it } from "vitest";
import { collectionState, nextPeriodStart, periodEnd, periodStart } from "./collections.js";

describe("collection rounds (ADR-143)", () => {
  it("finds the round holding a day: monthly on the start's day, or the month's last day when shorter", () => {
    expect(periodStart("monthly", "2027-01-31", "2027-01-30")).toBeNull();
    expect(periodStart("monthly", "2027-01-31", "2027-02-27")).toBe("2027-01-31");
    expect(periodStart("monthly", "2027-01-31", "2027-02-28")).toBe("2027-02-28");
    expect(periodStart("monthly", "2027-01-31", "2027-03-30")).toBe("2027-02-28");
    expect(periodStart("monthly", "2027-01-31", "2027-03-31")).toBe("2027-03-31");
    expect(periodStart("monthly", "2027-01-01", "2028-02-15")).toBe("2028-02-01");
    expect(nextPeriodStart("monthly", "2027-01-31", "2027-02-28")).toBe("2027-03-31");
    expect(periodEnd("monthly", "2027-01-01", "2027-12-01")).toBe("2027-12-31");
  });

  it("finds yearly rounds on the anniversary, and one-off collections have one round", () => {
    expect(periodStart("yearly", "2027-03-15", "2028-03-14")).toBe("2027-03-15");
    expect(periodStart("yearly", "2027-03-15", "2028-03-15")).toBe("2028-03-15");
    expect(periodStart("yearly", "2028-02-29", "2029-03-01")).toBe("2029-02-28");
    expect(periodEnd("yearly", "2027-01-01", "2027-01-01")).toBe("2027-12-31");
    expect(periodStart("once", "2027-01-05", "2030-06-01")).toBe("2027-01-05");
    expect(nextPeriodStart("once", "2027-01-05", "2027-01-05")).toBeNull();
    expect(periodEnd("once", "2027-01-05", "2027-01-05")).toBeNull();
  });

  it("says paid, part paid or not paid", () => {
    expect(collectionState(3_000_000n, 0n)).toBe("not_paid");
    expect(collectionState(3_000_000n, 1_500_000n)).toBe("part");
    expect(collectionState(3_000_000n, 3_000_000n)).toBe("paid");
    expect(collectionState(null, 1n)).toBe("paid");
    expect(collectionState(null, 0n)).toBe("not_paid");
  });
});
