/** Now, as a datetime-local value in the phone's own time. */
export function nowLocal(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/**
 * A day and maybe a time from a reading, as a datetime-local value; now when the day wasn't read. A moment later
 * than now on this phone can't be right, and can't be saved: it becomes now, and `capped` says so, to be checked.
 * That happens around midnight when the book's time zone, where "today" was read, is ahead of the phone's.
 */
export function whenFrom(day: string | null, time: string | null, at = new Date()) {
  const now = nowLocal(at);
  if (!day) return { when: now, capped: false };
  const read = `${day}T${time ?? now.slice(11, 16)}`;
  return read > now ? { when: now, capped: true } : { when: read, capped: false };
}

