/**
 * Many API tests work out "today" in Lagos when a file starts, then record sales "now". A file that starts a moment
 * before midnight in Lagos would record some of them on the next day, and its day totals would be wrong (this
 * happened in CI at 00:00 on 12 Dec 2026). So before each test file, wait out the last two minutes of the day,
 * until a little after midnight. Lagos has no daylight saving: midnight there is always 23:00 UTC.
 */
const LAGOS_MIDNIGHT_UTC_HOUR = 23;
const GUARD_MS = 2 * 60 * 1000;
const AFTER_MS = 15 * 1000;

/** How long to wait at this moment: 0 unless it is in the last two minutes before midnight in Lagos. */
export function msToWaitForLagosMidnight(now: number): number {
  const midnight = new Date(now);
  midnight.setUTCHours(LAGOS_MIDNIGHT_UTC_HOUR, 0, 0, 0);
  if (midnight.getTime() <= now) midnight.setUTCDate(midnight.getUTCDate() + 1);
  const untilMidnight = midnight.getTime() - now;
  return untilMidnight <= GUARD_MS ? untilMidnight + AFTER_MS : 0;
}

export async function waitUntilClearOfLagosMidnight(now = Date.now()): Promise<void> {
  const wait = msToWaitForLagosMidnight(now);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}
