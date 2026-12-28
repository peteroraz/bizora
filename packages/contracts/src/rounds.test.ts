import { describe, expect, it } from "vitest";
import { addMonths, nextRounds, roundsUntil, type ScheduleVersion } from "./rounds.js";

const v = (version: number, effectiveFrom: string, rules: ScheduleVersion["rules"]): ScheduleVersion => ({ id: `v${version}`, version, effectiveFrom, rules });
const dates = (rounds: { dueOn: string }[]) => rounds.map((round) => round.dueOn);

// Rounds from the rules (ADR-134): numbered from the first round, each version from its own date.
describe("rounds", () => {
  it("counts weekly rounds from the first round", () => {
    const rounds = roundsUntil([v(1, "2026-12-04", { frequency: "weekly", startOn: "2026-12-04" })], "2026-12-28");
    expect(rounds).toEqual([
      { number: 1, dueOn: "2026-12-04", versionId: "v1" },
      { number: 2, dueOn: "2026-12-11", versionId: "v1" },
      { number: 3, dueOn: "2026-12-18", versionId: "v1" },
      { number: 4, dueOn: "2026-12-25", versionId: "v1" },
    ]);
  });

  it("keeps the day of the month, and uses the last day of a shorter month", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    const rounds = roundsUntil([v(1, "2027-01-31", { frequency: "monthly", startOn: "2027-01-31" })], "2027-05-31");
    expect(dates(rounds)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
  });

  it("changes from a rule version's date only: earlier rounds keep their rules and numbers", () => {
    const versions = [v(1, "2027-01-01", { frequency: "weekly", startOn: "2027-01-01" }), v(2, "2027-01-20", { frequency: "monthly", startOn: "2027-01-01" })];
    const rounds = roundsUntil(versions, "2027-04-30");
    expect(rounds.map((round) => [round.number, round.dueOn, round.versionId])).toEqual([
      [1, "2027-01-01", "v1"],
      [2, "2027-01-08", "v1"],
      [3, "2027-01-15", "v1"],
      [4, "2027-02-01", "v2"],
      [5, "2027-03-01", "v2"],
      [6, "2027-04-01", "v2"],
    ]);
  });

  it("uses the later of two versions from the same date", () => {
    const versions = [v(1, "2027-01-01", { frequency: "weekly", startOn: "2027-01-01" }), v(2, "2027-02-01", { frequency: "daily", startOn: "2027-02-01" }), v(3, "2027-02-01", { frequency: "every_2_weeks", startOn: "2027-02-01" })];
    expect(dates(roundsUntil(versions, "2027-03-01")).slice(-3)).toEqual(["2027-02-01", "2027-02-15", "2027-03-01"]);
  });

  it("uses the group's own dates for custom rounds, in order and once each", () => {
    const versions = [v(1, "2027-03-05", { frequency: "custom", startOn: "2027-03-05", customDates: ["2027-06-01", "2027-03-05", "2027-06-01", "2027-04-20"] })];
    expect(dates(roundsUntil(versions, "2027-12-31"))).toEqual(["2027-03-05", "2027-04-20", "2027-06-01"]);
    expect(dates(nextRounds(versions, "2027-03-05", 5))).toEqual(["2027-04-20", "2027-06-01"]);
  });

  it("works out a long daily history quickly, and the next rounds after today", () => {
    const versions = [v(1, "2020-01-01", { frequency: "daily", startOn: "2020-01-01" })];
    const rounds = roundsUntil(versions, "2026-12-28");
    expect(rounds.at(-1)).toMatchObject({ number: 2554, dueOn: "2026-12-28" });
    expect(nextRounds(versions, "2026-12-28", 2).map((round) => [round.number, round.dueOn])).toEqual([
      [2555, "2026-12-29"],
      [2556, "2026-12-30"],
    ]);
  });
});
