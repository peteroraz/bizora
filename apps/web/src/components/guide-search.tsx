"use client";

import { buildHelpIndex, searchHelp, type HelpEntry, type HelpIndex } from "@bizora/help/search";
import { Input } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";

/** Search the guides in your own words, with the same search as Zora (ADR-096), on the phone. */
export function GuideSearch() {
  const t = useTranslations("guide");
  const [index, setIndex] = useState<HelpIndex | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    import("@bizora/help/articles.json")
      .then((bundle) => {
        if (cancelled) return;
        const articles = ((bundle as { default?: { articles: HelpEntry[] } }).default ?? (bundle as unknown as { articles: HelpEntry[] })).articles;
        setIndex(buildHelpIndex(articles));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const hits = useMemo(() => (index && query.trim().length >= 2 ? searchHelp(index, query, {}, 5) : []), [index, query]);

  return (
    <div className="mt-6 space-y-2">
      <label htmlFor="guide-search" className="text-sm font-medium">
        {t("search")}
      </label>
      <Input id="guide-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("searchPlaceholder")} maxLength={300} autoComplete="off" />
      {query.trim().length >= 2 && index ? (
        hits.length > 0 ? (
          <ul className="divide-y divide-border rounded-card border border-border" data-testid="guide-hits">
            {hits.map((hit) => (
              <li key={hit.article.id}>
                <Link href={`/guide/${hit.article.id}`} className="block p-3 hover:bg-secondary">
                  <span className="font-medium text-primary">{hit.article.title}</span>
                  <span className="mt-0.5 block text-sm text-muted">{hit.article.short}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t("noHits")}</p>
        )
      ) : null}
    </div>
  );
}
