import { AsyncLocalStorage } from "node:async_hooks";
import type { CostActivity } from "@bizora/contracts";

/**
 * Measuring what each business uses (ADR-093). A request runs inside a meter scope; once the tenant guard knows the
 * business, it writes it into the scope, so an email, a PDF, a phone alert or an AI read made anywhere during that
 * request is counted for that business without passing it along. Work outside a request (jobs) names its business,
 * or counts as Bukzora's own.
 */
export type MeterScope = { tenantId: string | null };
export type Usage = {
  activity: CostActivity;
  detail: string;
  count?: number;
  tokensIn?: number;
  tokensOut?: number;
  serverMs?: number;
  bytes?: number;
  /** Given by work outside a request; inside one, the scope's business is used. */
  tenantId?: string | null;
};
export type MeteredUsage = Usage & { tenantId: string | null; at: Date };

const scopes = new AsyncLocalStorage<MeterScope>();
let sink: ((usage: MeteredUsage) => void) | null = null;

/** Runs a request inside a fresh scope, and gives the scope to whoever records the request at its end. */
export function runInMeterScope<T>(run: (scope: MeterScope) => T): T {
  const scope: MeterScope = { tenantId: null };
  return scopes.run(scope, () => run(scope));
}

/** The business this request works for, once known. */
export function meterTenant(tenantId: string | null | undefined) {
  const scope = scopes.getStore();
  if (scope && tenantId) scope.tenantId = tenantId;
}

/** Counts usage. Never throws, never waits: measuring must not slow down or break what it measures. */
export function meter(usage: Usage) {
  if (!sink) return;
  try {
    const tenantId = usage.tenantId !== undefined ? usage.tenantId : (scopes.getStore()?.tenantId ?? null);
    sink({ ...usage, tenantId, at: new Date() });
  } catch {
    // Measuring is never worth failing a request for.
  }
}

/** Set by the meter service while the app runs. */
export function setMeterSink(next: ((usage: MeteredUsage) => void) | null) {
  sink = next;
}

/** The screen or job a request belongs to, from its path, for counting server time per activity. */
export function requestArea(path: string, status: number) {
  if (status === 404) return "not_found";
  if (path.startsWith("/api/v1/public/")) return "storefront";
  if (path.startsWith("/api/admin/")) return "admin";
  if (path.startsWith("/api/internal/")) return "jobs";
  const match = /^\/api\/v1\/([a-z][a-z-]{0,29})(?:\/|$|\?)/.exec(path);
  return match?.[1] ?? "other";
}
