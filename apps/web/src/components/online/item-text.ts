import type { PublicOnlineItem } from "@bizora/contracts";
import { formatCurrency } from "../../i18n/format";

type T = (key: string, values?: Record<string, string | number>) => string;

/** Units that read as "each" are not worth saying: "₦2,500" rather than "₦2,500 per piece". */
const PLAIN_UNITS = new Set(["piece", "pieces", "pc", "pcs", "unit", "units", "each", "item"]);

/** "₦75,000" rather than "₦75,000.00": customers read whole prices without the kobo. Part amounts keep them. */
export function shopPrice(amountMinor: bigint, currency: string, locale: string) {
  const text = formatCurrency(amountMinor, currency, locale);
  const parts = new Intl.NumberFormat(locale, { style: "currency", currency }).formatToParts(1.5);
  const digits = parts.find((part) => part.type === "fraction")?.value.length ?? 0;
  if (digits === 0 || amountMinor % 10n ** BigInt(digits) !== 0n) return text;
  return text.replace(`${parts.find((part) => part.type === "decimal")?.value ?? "."}${"0".repeat(digits)}`, "");
}

/** What a customer sees for the price: the amount, "Ask for price", or nothing when the owner hides it. */
export function priceText(item: Pick<PublicOnlineItem, "priceMinor" | "priceMode">, currency: string, locale: string, t: T) {
  if (item.priceMode === "hidden") return null;
  if (item.priceMode === "request" || item.priceMinor === null) return t("askPrice");
  return shopPrice(BigInt(item.priceMinor), currency, locale);
}

export function unitText(item: Pick<PublicOnlineItem, "unit" | "priceMode" | "priceMinor">, t: T) {
  if (item.priceMode !== "price" || item.priceMinor === null || !item.unit || PLAIN_UNITS.has(item.unit.toLowerCase())) return null;
  return t("perUnit", { unit: item.unit });
}

export function whatsappHref(phone: string, text: string) {
  return `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
}

/**
 * Items in the owner's order, grouped by their group name; items with no group go last. A short list stays one
 * grid: groups of one or two items would leave half-empty rows.
 */
export function groupItems(items: PublicOnlineItem[]) {
  if (items.length <= 8) return { named: [] as [string, PublicOnlineItem[]][], rest: items };
  const groups = new Map<string, PublicOnlineItem[]>();
  for (const item of items) {
    const key = item.category?.trim() || "";
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const named = [...groups.entries()].filter(([key]) => key !== "");
  const rest = groups.get("");
  return { named, rest: rest ?? [] };
}

export function groupAnchor(name: string) {
  return `group-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "items"}`;
}

/** "Ends today", "Ends tomorrow", "Ends in 3 days": only for promotions ending within a week (ADR-079). */
export function endsText(promoEnds: string | null, today: string, t: T) {
  if (!promoEnds) return null;
  const days = Math.round((Date.parse(`${promoEnds}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (!Number.isFinite(days) || days < 0 || days > 7) return null;
  return days === 0 ? t("endsToday") : days === 1 ? t("endsTomorrow") : t("endsIn", { days });
}

/** What the customer's search matches: the name, the group and the words about the item, in lower case. */
export function searchText(item: Pick<PublicOnlineItem, "name" | "category" | "description">) {
  return [item.name, item.category, item.description].filter(Boolean).join(" ").toLowerCase().slice(0, 400);
}
