import { parseAmount } from "@bizora/contracts";

export const statusTone = { active: "success", on_hold: "warning", left: "neutral" } as const;

/** A member's own contribution, when it differs from the group's: null when empty, false when it isn't an amount. */
export function readMemberAmount(form: FormData, currency: string): string | null | false {
  const text = String(form.get("contribution") ?? "").trim();
  if (!text) return null;
  const minor = parseAmount(text, currency);
  return minor && minor > 0n ? minor.toString() : false;
}
