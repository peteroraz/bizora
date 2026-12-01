"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

/**
 * Search and group chips on a storefront's goods page (ADR-079). The items are already on the page; this only shows
 * or hides them, so it is instant, works on a slow connection, and adds little to the page.
 */
export function ShopFilter({ groups, color, targetId }: { groups: string[]; color: string; targetId: string }) {
  const t = useTranslations("storefront.filter");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const [shown, setShown] = useState<number | null>(null);

  useEffect(() => {
    const root = document.getElementById(targetId);
    if (!root) return;
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let count = 0;
    for (const element of root.querySelectorAll<HTMLElement>("[data-item]")) {
      const text = element.dataset.search ?? "";
      const match = (!group || element.dataset.group === group) && words.every((word) => text.includes(word));
      element.hidden = !match;
      if (match) count += 1;
    }
    // A group heading with nothing left under it goes too.
    for (const section of root.querySelectorAll<HTMLElement>("[data-section]")) {
      section.hidden = section.querySelector("[data-item]:not([hidden])") === null;
    }
    setShown(words.length > 0 || group ? count : null);
  }, [query, group, targetId]);

  return (
    <div className="space-y-3" data-testid="shop-filter">
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("search")}
        aria-label={t("search")}
        enterKeyHint="search"
        className="h-12 w-full rounded-control border border-border bg-card px-4 text-base outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
        style={{ ["--brand" as string]: color }}
      />
      {groups.length > 1 ? (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label={t("groups")}>
          {[null, ...groups].map((name) => {
            const active = group === name;
            return (
              <button
                key={name ?? "all"}
                type="button"
                aria-pressed={active}
                onClick={() => setGroup(name)}
                className="shrink-0 rounded-pill border px-3 py-1.5 text-sm"
                style={active ? { backgroundColor: color, borderColor: color, color: "white" } : undefined}
              >
                {name ?? t("all")}
              </button>
            );
          })}
        </div>
      ) : null}
      {shown !== null ? (
        <p className="text-sm text-muted" aria-live="polite">
          {shown === 0 ? t("none") : t("shown", { count: shown })}
        </p>
      ) : null}
    </div>
  );
}
