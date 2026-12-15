/**
 * Who to call today in the pilot (ADR-045, 15 Dec 2026): where each business is in its first steps, and whether it
 * seems stuck. Worked out from dates only, so it never needs anything a business typed.
 */
export type PilotStage = "setup" | "products" | "selling" | "quiet";
export type PilotCallReason = "noProduct" | "noSale" | "quiet";
export type PilotCall = { reason: PilotCallReason; since: string; days: number };

const DAY = 86_400_000;
/** Days before a call: signed up with no product, products with no sale, and no one using it. */
export const CALL_AFTER_DAYS = { noProduct: 1, noSale: 2, quiet: 3 } as const;

type Steps = { registered: string | null; product: string | null; sale: string | null };

export function pilotStage(input: { sample: boolean; lastActive: string | null; firstSteps: Steps }, now = new Date()): { stage: PilotStage; call: PilotCall | null } {
  const daysSince = (iso: string) => Math.floor((now.getTime() - new Date(iso).getTime()) / DAY);
  const call = (reason: PilotCallReason, since: string | null, after: number): PilotCall | null => {
    if (input.sample || !since) return null;
    const days = daysSince(since);
    return days >= after ? { reason, since, days } : null;
  };
  const { registered, product, sale } = input.firstSteps;
  if (!product) return { stage: "setup", call: call("noProduct", registered, CALL_AFTER_DAYS.noProduct) };
  if (!sale) return { stage: "products", call: call("noSale", product, CALL_AFTER_DAYS.noSale) };
  const quietSince = input.lastActive ?? sale;
  if (daysSince(quietSince) >= CALL_AFTER_DAYS.quiet) return { stage: "quiet", call: call("quiet", quietSince, CALL_AFTER_DAYS.quiet) };
  return { stage: "selling", call: null };
}
