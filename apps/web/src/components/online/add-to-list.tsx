"use client";

import { useTranslations } from "next-intl";
import { useOrderList, type ListLine } from "./order-list-store";

/** Puts an item on the customer's order list (ADR-079). Shows how many are on the list once added. */
export function AddToList({ handle, item, color, compact }: { handle: string; item: Omit<ListLine, "quantity">; color: string; compact?: boolean }) {
  const t = useTranslations("storefront.list");
  const list = useOrderList(handle);
  const line = list.lines.find((entry) => entry.slug === item.slug);
  if (line) {
    return (
      <div className={`flex items-center gap-1 ${compact ? "mt-1.5" : ""}`} data-testid="list-stepper">
        <button type="button" className="flex h-9 w-9 items-center justify-center rounded-control border border-border text-lg" aria-label={t("less", { item: item.name })} onClick={() => list.setQuantity(item.slug, line.quantity - 1)}>
          −
        </button>
        <span className="min-w-8 text-center text-sm font-semibold tabular-nums" aria-live="polite">
          {line.quantity}
        </span>
        <button type="button" className="flex h-9 w-9 items-center justify-center rounded-control border border-border text-lg" aria-label={t("more", { item: item.name })} onClick={() => list.setQuantity(item.slug, line.quantity + 1)}>
          +
        </button>
      </div>
    );
  }
  return (
    <button type="button" className={`inline-flex items-center rounded-control border font-medium ${compact ? "mt-1.5 h-9 px-3 text-sm" : "h-11 px-5"}`} style={{ borderColor: color, color }} onClick={() => list.add(item)} aria-label={t("addOne", { item: item.name })}>
      {t("add")}
    </button>
  );
}
