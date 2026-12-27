"use client";

import { buildHelpIndex, helpFor, screenToOpen, searchHelp, type HelpEntry, type HelpIndex } from "@bizora/help/search";
import { Button, Input, Skeleton } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { HelpMarkdown } from "../../../components/help-markdown";
import { MessageSupport, type MessageSupportHandle } from "./message-support";

/** My Books help reads best in this order: starting, recording, then the rest. */
const FIRST = ["my-books-start", "my-books-record", "my-books-receipt-voice", "my-books-correct", "my-books-confirmation", "my-books-categories-people", "my-books-reports"];
const order = (entry: HelpEntry) => {
  const index = FIRST.indexOf(entry.id);
  return index === -1 ? FIRST.length : index;
};

/**
 * Help in My Books (ADR-127): search in your own words, with the same search as Zora, and every My Books guide to
 * read here. Only My Books help, and the account help its screens share with the business app. The search sends
 * nothing: the articles come with the app, so it works with no network once opened. Below, Message Bukzora (ADR-130).
 */
export default function MeHelpPage() {
  const t = useTranslations("me.help");
  const [entries, setEntries] = useState<HelpEntry[] | null>(null);
  const [index, setIndex] = useState<HelpIndex | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const support = useRef<MessageSupportHandle>(null);

  useEffect(() => {
    let cancelled = false;
    import("@bizora/help/articles.json")
      .then((bundle) => {
        if (cancelled) return;
        const articles = ((bundle as { default?: { articles: HelpEntry[] } }).default ?? (bundle as unknown as { articles: HelpEntry[] })).articles;
        const mine = helpFor(articles, "my-books").sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title));
        setEntries(mine);
        setIndex(buildHelpIndex(mine));
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const hits = useMemo(() => (index && query.trim().length >= 2 ? searchHelp(index, query, {}, 3) : []), [index, query]);

  function show(id: string) {
    setOpen(id);
    window.setTimeout(() => document.getElementById(`help-${id}`)?.scrollIntoView?.({ block: "start", behavior: "smooth" }), 0);
  }

  return (
    <div className="space-y-6" data-testid="me-help">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>

      <div className="space-y-2">
        <label htmlFor="me-help-search" className="text-sm font-medium">
          {t("search")}
        </label>
        <Input id="me-help-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("searchPlaceholder")} maxLength={300} autoComplete="off" />
        {query.trim().length >= 2 && index ? (
          hits.length > 0 ? (
            <ul className="divide-y divide-border rounded-card border border-border" data-testid="me-help-hits">
              {hits.map((hit) => (
                <li key={hit.article.id}>
                  <button type="button" onClick={() => show(hit.article.id)} className="block w-full p-3 text-left hover:bg-secondary">
                    <span className="font-medium text-primary">{hit.article.title}</span>
                    <span className="mt-0.5 block text-sm text-muted">{hit.article.short}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-muted">{t("noHits")}</p>
              <Button type="button" size="sm" variant="outline" onClick={() => support.current?.ask(query.trim())}>
                {t("askSupport")}
              </Button>
            </div>
          )
        ) : null}
      </div>

      {failed ? (
        <p className="text-sm text-danger" role="alert">
          {t("failed")}
        </p>
      ) : entries === null ? (
        <Skeleton className="h-48 w-full" />
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border bg-card">
          {entries.map((entry) => {
            const screen = screenToOpen(entry, "my-books");
            return (
              <li key={entry.id} id={`help-${entry.id}`} className="scroll-mt-20">
                <details open={open === entry.id} onToggle={(event) => setOpen(event.currentTarget.open ? entry.id : open === entry.id ? null : open)}>
                  <summary className="cursor-pointer list-none p-4 hover:bg-secondary">
                    <span className="font-medium text-primary">{entry.title}</span>
                    <span className="mt-0.5 block text-sm text-muted">{entry.short}</span>
                  </summary>
                  <div className="space-y-3 px-4 pb-4 text-sm" data-testid={`me-help-${entry.id}`}>
                    <HelpMarkdown markdown={entry.body} />
                    {screen ? (
                      <Link href={screen} className="inline-flex min-h-10 items-center rounded-control bg-primary px-4 font-medium text-primary-fg">
                        {t("open")}
                      </Link>
                    ) : null}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}

      <MessageSupport ref={support} />

      <p className="text-sm">
        <Link href="/guide" className="font-medium text-primary underline-offset-2 hover:underline">
          {t("allGuides")}
        </Link>
      </p>
    </div>
  );
}
