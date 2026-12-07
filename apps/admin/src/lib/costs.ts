import type { CostActivityLine, CostBucket, CostBusinessLine, CostPeriod } from "@bizora/contracts";

export type CostOverview = {
  period: CostPeriod;
  ending: string;
  start: string;
  end: string;
  totals: CostBucket & { sharedMicros: string };
  series: CostBucket[];
  google: { service: string; currency: string; costMicros: string; creditsMicros: string; netMicros: string }[];
  fixed: { id: string; name: string; provider: "google" | "other"; monthlyMicros: string; inPeriodMicros: string }[];
  activities: CostActivityLine[];
  businesses: CostBusinessLine[];
};

export type BusinessCosts = {
  tenantId: string;
  name: string;
  period: CostPeriod;
  ending: string;
  start: string;
  end: string;
  totals: { start: string; end: string; measuredMicros: string; sharedMicros: string; totalMicros: string };
  series: { start: string; end: string; measuredMicros: string; sharedMicros: string; totalMicros: string }[];
  activities: CostActivityLine[];
};

/** Millionths of a dollar as dollars: cents normally, four places for amounts under a cent. Never through floating point. */
export function usd(micros: string | null | undefined) {
  const value = BigInt(micros ?? "0");
  const negative = value < 0n;
  const abs = negative ? -value : value;
  if (abs !== 0n && abs < 10_000n) return `${negative ? "-" : ""}$0.${((abs + 50n) / 100n).toString().padStart(4, "0")}`;
  const cents = (abs + 5_000n) / 10_000n;
  const dollars = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}$${dollars}.${(cents % 100n).toString().padStart(2, "0")}`;
}

/** A whole number with thousands separators, from a string so large counts stay exact. */
export function whole(value: string | number) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A short name for a day, week, month or year, for a chart's labels. */
export function bucketLabel(period: CostPeriod, start: string) {
  const [year, month, day] = start.split("-").map(Number) as [number, number, number];
  if (period === "year") return String(year);
  if (period === "month") return `${MONTHS[month - 1]} ${String(year).slice(2)}`;
  return `${day} ${MONTHS[month - 1]}`;
}

/** Today in Lagos, as the API counts days. */
export function lagosToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
