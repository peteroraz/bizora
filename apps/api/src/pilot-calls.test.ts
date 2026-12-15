import { describe, expect, it } from "vitest";
import { pilotStage } from "./modules/admin/pilot-calls.js";

const now = new Date("2026-12-15T09:00:00.000Z");
const ago = (days: number, hours = 0) => new Date(now.getTime() - (days * 24 + hours) * 3_600_000).toISOString();
const business = (steps: { registered?: string | null; product?: string | null; sale?: string | null }, lastActive: string | null = null, sample = false) => ({
  sample,
  lastActive,
  firstSteps: { registered: steps.registered ?? ago(10), product: steps.product ?? null, sale: steps.sale ?? null },
});

describe("pilot: who to call today", () => {
  it("calls a business with no product a day after it signed up", () => {
    expect(pilotStage(business({ registered: ago(0, 20) }), now)).toEqual({ stage: "setup", call: null });
    expect(pilotStage(business({ registered: ago(3) }), now)).toEqual({ stage: "setup", call: { reason: "noProduct", since: ago(3), days: 3 } });
  });

  it("calls a business with products but no sale two days after its first product", () => {
    expect(pilotStage(business({ product: ago(1) }, ago(0)), now)).toEqual({ stage: "products", call: null });
    expect(pilotStage(business({ product: ago(2, 1) }, ago(0)), now).call).toEqual({ reason: "noSale", since: ago(2, 1), days: 2 });
  });

  it("calls a selling business that has been quiet for three days, and leaves busy ones alone", () => {
    expect(pilotStage(business({ product: ago(9), sale: ago(8) }, ago(1)), now)).toEqual({ stage: "selling", call: null });
    expect(pilotStage(business({ product: ago(9), sale: ago(8) }, ago(4)), now)).toEqual({ stage: "quiet", call: { reason: "quiet", since: ago(4), days: 4 } });
    // Never signed in again since the first sale: quiet from the sale.
    expect(pilotStage(business({ product: ago(9), sale: ago(5) }, null), now).call?.reason).toBe("quiet");
  });

  it("never asks to call a sample business", () => {
    expect(pilotStage(business({ registered: ago(30) }, null, true), now)).toEqual({ stage: "setup", call: null });
  });
});
