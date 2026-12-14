import { COST_RATES, type CostActivity, type CostRateKey } from "@bizora/contracts";

/**
 * Pricing measured activity (ADR-093), in whole numbers only: prices are turned into picodollars (a millionth of a
 * millionth of a dollar) per unit, costs are added up in picodollars and kept in nanodollars. No floating point.
 */
export type Rates = Record<CostRateKey, bigint>;
export type Measured = { activity: CostActivity; detail: string; count: bigint; tokensIn: bigint; tokensOut: bigint; serverMs: bigint; bytes: bigint };

/** The memory each API server has (Cloud Run's 512 MiB default): half a GiB for every second of server time. */
const MEMORY_HALVES = 1n;
const PICO = 1_000_000_000_000n;

/** "1.50" → 1500000000000 picodollars. Up to 9 decimals, as the rates table keeps them. */
export function dollarsToPico(text: string) {
  const match = /^(\d+)(?:\.(\d{1,12}))?$/.exec(text.trim());
  if (!match) throw new Error(`Not a dollar amount: ${text}`);
  const whole = BigInt(match[1] as string);
  const fraction = BigInt(((match[2] ?? "") + "000000000000").slice(0, 12));
  return whole * PICO + fraction;
}

/** Picodollars per unit of each rate: a price per 1M tokens becomes a price per token. */
export function ratesPerUnit(prices: Partial<Record<CostRateKey, string>>): Rates {
  const rates = {} as Rates;
  for (const key of Object.keys(COST_RATES) as CostRateKey[]) {
    const price = prices[key];
    rates[key] = price === undefined ? 0n : dollarsToPico(price) / BigInt(COST_RATES[key].per);
  }
  return rates;
}

function daysInMonth(day: string) {
  const [year, month] = day.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** What a day's measured activity cost, in nanodollars. */
export function costNanos(row: Measured, rates: Rates, day: string) {
  let pico = 0n;
  if (row.activity === "request") {
    // Cloud Run bills CPU and memory while a request is answered, each request, and the bytes sent back.
    pico += row.count * rates.request;
    pico += (row.serverMs * rates["server.cpu"]) / 1000n;
    pico += (row.serverMs * rates["server.memory"] * MEMORY_HALVES) / 2000n;
    pico += row.bytes * rates.egress;
  } else if (row.activity === "ai_read") {
    pico += row.tokensIn * rates["ai.input"] + row.tokensOut * rates["ai.output"];
  } else if (row.activity === "email") {
    pico += row.count * rates.email;
  } else if (row.activity === "storage") {
    // What is stored on a day costs one day's share of a month.
    pico += (row.bytes * rates.storage) / BigInt(daysInMonth(day));
  }
  // PDFs and phone alerts cost server time, counted with their requests; they are counted, not priced again.
  return pico / 1000n;
}

/** Nanodollars to micros (millionths of a dollar), rounded to the nearest. */
export const nanosToMicros = (nanos: bigint) => (nanos + 500n) / 1000n;

/** The day in Lagos, where Bukzora's staff work, as YYYY-MM-DD. */
export function costDay(at: Date, timeZone = "Africa/Lagos") {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}
