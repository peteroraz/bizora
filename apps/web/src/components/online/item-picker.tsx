"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { ONLINE_ADD_ALL_KINDS } from "@bizora/contracts";
import { Badge, Button, Input, Sheet, useToast } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatCurrency } from "../../i18n/format";
import { api } from "../../lib/api";
import { failure } from "./online-types";

type Candidate = { productId: string | null; savedItemId: string | null; name: string; kind: "product" | "service" | "item"; priceMinor: string | null };
type Kind = (typeof ONLINE_ADD_ALL_KINDS)[number];

/**
 * Add products, services and remembered typed items to the storefront: one tap each, or all that the search and
 * the chosen kind find (ADR-079).
 */
export default function ItemPicker({ currency, onClose, onAdded }: { currency: string; onClose: () => void; onAdded: () => void }) {
  const t = useTranslations("online.picker");
  const errors = useTranslations("online.errors");
  const locale = useFormatLocale();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [items, setItems] = useState<Candidate[] | null>(null);
  const [total, setTotal] = useState(0);
  const [adding, setAdding] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let live = true;
    setItems(null);
    setConfirming(false);
    const timer = window.setTimeout(async () => {
      const response = await api(`/api/v1/online/candidates?q=${encodeURIComponent(query.trim())}&kind=${kind}`).catch(() => null);
      if (!live) return;
      const payload = response?.ok ? (await response.json()).data : null;
      setItems(payload?.candidates ?? []);
      setTotal(payload?.total ?? 0);
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query, kind, refresh]);

  async function add(item: Candidate) {
    const key = item.productId ?? item.savedItemId ?? "";
    setAdding(key);
    const body = item.productId ? { productId: item.productId } : { savedItemId: item.savedItemId };
    const response = await api("/api/v1/online/listings", { method: "POST", body: JSON.stringify(body) }).catch(() => null);
    setAdding(null);
    if (!response?.ok) return toast.push(await failure(response, errors("generic")), "danger");
    toast.push(t("added", { name: item.name }), "success");
    setItems((current) => current?.filter((entry) => (entry.productId ?? entry.savedItemId) !== key) ?? null);
    setTotal((count) => Math.max(0, count - 1));
    onAdded();
  }

  async function addAll() {
    setAdding("all");
    const response = await api("/api/v1/online/listings/add-all", { method: "POST", body: JSON.stringify({ q: query.trim(), kind }) }).catch(() => null);
    setAdding(null);
    setConfirming(false);
    if (!response?.ok) return toast.push(await failure(response, errors("generic")), "danger");
    const result = (await response.json()).data as { added: number; limitedTo: number | null };
    // ADR-103: on a plan that shows a few items, only as many as there was room for were added.
    toast.push(result.limitedTo === null ? t("addAllDone", { count: result.added }) : t("addAllLimited", { count: result.added, limit: result.limitedTo }), "success");
    setRefresh((count) => count + 1);
    onAdded();
  }

  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())} title={t("title")}>
      <div className="space-y-4" data-testid="online-picker">
        <Input aria-label={t("search")} placeholder={t("search")} value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("title")}>
          {ONLINE_ADD_ALL_KINDS.map((entry) => (
            <Button key={entry} type="button" size="sm" variant={kind === entry ? "secondary" : "ghost"} aria-pressed={kind === entry} onClick={() => setKind(entry)}>
              {t(`kinds.${entry}`)}
            </Button>
          ))}
        </div>
        {total > 1 ? (
          confirming ? (
            <div className="space-y-2 rounded-control border border-border p-3" role="alert">
              <p className="text-sm">{t("addAllConfirm", { count: total })}</p>
              <div className="flex gap-2">
                <Button type="button" size="sm" disabled={adding === "all"} onClick={() => void addAll()}>
                  {t("addAllYes", { count: total })}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                  {t("done")}
                </Button>
              </div>
            </div>
          ) : (
            <Button type="button" variant="outline" className="w-full" onClick={() => setConfirming(true)}>
              {t("addAll", { count: total })}
            </Button>
          )
        ) : null}
        {items === null ? <p className="text-sm text-muted">{t("searching")}</p> : null}
        {items?.length === 0 ? <p className="text-sm text-muted">{t("none")}</p> : null}
        <ul className="divide-y divide-border">
          {items?.map((item) => {
            const key = item.productId ?? item.savedItemId ?? item.name;
            return (
              <li key={key} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{item.name}</span>
                  <span className="flex items-center gap-2 text-sm text-muted">
                    <Badge tone="neutral">{t(item.kind)}</Badge>
                    <span className="tabular-nums">{item.priceMinor === null ? t("noPrice") : formatCurrency(BigInt(item.priceMinor), currency, locale)}</span>
                  </span>
                </span>
                <Button size="sm" variant="secondary" disabled={adding === key || adding === "all"} onClick={() => void add(item)} aria-label={t("addOne", { name: item.name })}>
                  {t("add")}
                </Button>
              </li>
            );
          })}
        </ul>
        {items && total > items.length ? <p className="text-xs text-muted">{t("more", { count: total })}</p> : null}
        <Button variant="outline" className="w-full" onClick={onClose}>
          {t("done")}
        </Button>
      </div>
    </Sheet>
  );
}
