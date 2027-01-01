import type { Period } from "../../../../../components/reports/shared";

/**
 * Today in the book's own time zone, as YYYY-MM-DD: the book counts its days there, whatever the phone's clock says
 * (a phone set to another zone, or the hour around midnight).
 */
export const today = (timeZone = "Africa/Lagos") => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  }
};

/** The first and last day of the week (Monday first), month or year holding `day`. */
export function bounds(period: Period, day: string) {
  const date = new Date(`${day}T00:00:00Z`);
  const iso = (value: Date) => value.toISOString().slice(0, 10);
  if (period === "week") {
    const monday = new Date(date);
    monday.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    return { from: iso(monday), to: iso(sunday) };
  }
  if (period === "month") return { from: iso(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))), to: iso(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))) };
  return { from: `${date.getUTCFullYear()}-01-01`, to: `${date.getUTCFullYear()}-12-31` };
}

