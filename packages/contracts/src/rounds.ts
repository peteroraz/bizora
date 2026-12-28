/**
 * A group's rounds (ADR-134, CO3): the dates contributions fall due, worked out from the rule versions. Each version
 * sets the rounds from its date until the next version's; past rounds keep the rules they ran under. Round numbers
 * count from the group's first round, so they match what members already call them ("round 7").
 */

export type RoundRules = { frequency: string; startOn: string; customDates?: string[] | null };
export type ScheduleVersion = { id: string; version: number; effectiveFrom: string; rules: RoundRules };
export type ScheduledRound = { number: number; dueOn: string; versionId: string };

/** How far a schedule is ever worked out: about 30 years of daily rounds. */
const MAX_ROUNDS = 11_000;

const toDays = (day: string) => Math.floor(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000);
const fromDays = (days: number) => new Date(days * 86_400_000).toISOString().slice(0, 10);

/** Adds days to a date like 2027-01-05. */
export function addDays(day: string, days: number) {
  return fromDays(toDays(day) + days);
}

/** The same day of the month, `months` later; the month's last day when it is shorter (31 Jan → 28 Feb). */
export function addMonths(day: string, months: number) {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7)) - 1 + months;
  const target = new Date(Date.UTC(year, month, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(Number(day.slice(8, 10)), last))).toISOString().slice(0, 10);
}

const PERIOD_DAYS: Record<string, number> = { daily: 1, weekly: 7, every_2_weeks: 14 };

/** One version's due dates on or after `from` and before `before` (null: no end), in order. */
function versionDates(rules: RoundRules, from: string, before: string | null, until: string, room: number): string[] {
  const start = from > rules.startOn ? from : rules.startOn;
  const end = before && before <= until ? addDays(before, -1) : until;
  if (start > end || room <= 0) return [];
  const dates: string[] = [];
  if (rules.frequency === "custom") {
    for (const date of [...new Set(rules.customDates ?? [])].sort()) if (date >= start && date <= end && dates.length < room) dates.push(date);
    return dates;
  }
  const period = PERIOD_DAYS[rules.frequency];
  if (period) {
    const first = toDays(rules.startOn);
    let k = Math.max(0, Math.ceil((toDays(start) - first) / period));
    for (let at = first + k * period; at <= toDays(end) && dates.length < room; k += 1, at = first + k * period) dates.push(fromDays(at));
    return dates;
  }
  // Monthly: the start's day of the month, counted from the first round each time so a short month doesn't drift it.
  let k = Math.max(0, (Number(start.slice(0, 4)) - Number(rules.startOn.slice(0, 4))) * 12 + Number(start.slice(5, 7)) - Number(rules.startOn.slice(5, 7)) - 1);
  for (let date = addMonths(rules.startOn, k); date <= end && dates.length < room; k += 1, date = addMonths(rules.startOn, k)) if (date >= start) dates.push(date);
  return dates;
}

/** The versions that ever apply, oldest first: of two on the same date, the later one. */
function inForce(versions: ScheduleVersion[]) {
  const sorted = [...versions].sort((a, b) => (a.effectiveFrom === b.effectiveFrom ? a.version - b.version : a.effectiveFrom < b.effectiveFrom ? -1 : 1));
  return sorted.filter((version, index) => sorted[index + 1]?.effectiveFrom !== version.effectiveFrom);
}

/** Every round from the first up to and including `until`, numbered from 1. */
export function roundsUntil(versions: ScheduleVersion[], until: string): ScheduledRound[] {
  const applying = inForce(versions);
  const rounds: ScheduledRound[] = [];
  applying.forEach((version, index) => {
    const from = index === 0 ? version.rules.startOn : version.effectiveFrom;
    const before = applying[index + 1]?.effectiveFrom ?? null;
    for (const dueOn of versionDates(version.rules, from, before, until, MAX_ROUNDS - rounds.length)) {
      if (rounds.at(-1) && rounds.at(-1)!.dueOn >= dueOn) continue;
      rounds.push({ number: rounds.length + 1, dueOn, versionId: version.id });
    }
  });
  return rounds;
}

/** The next `count` rounds after `today`, looking up to two years ahead. */
export function nextRounds(versions: ScheduleVersion[], today: string, count: number): ScheduledRound[] {
  return roundsUntil(versions, addDays(today, 731))
    .filter((round) => round.dueOn > today)
    .slice(0, count);
}
