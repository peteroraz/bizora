"use client";

import { Badge, Button, Input, Sheet, useToast } from "@bizora/ui";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatCurrency } from "../../i18n/format";
import { api } from "../../lib/api";
import { failure } from "./online-types";

type Candidate = { productId: string | null; savedItemId: string | null; name: string; kind: "product" | "service" | "item"; priceMinor: string | null };

/** Add products, services and remembered typed items to the storefront, one tap each (ADR-078). */
export default function ItemPicker({ currency, onClose, onAdded }: { currency: string; onClose: () => void; onAdded: () => void }) {
  const t = useTranslations("online.picker");
  const errors = useTranslations("online.errors");
  const locale = useLocale();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Candidate[] | null>(null);
  const [adding, setAdding] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setItems(null);
    const timer = window.setTimeout(async () => {
      const response = await api(`/api/v1/online/candidates?q=${encodeURIComponent(query.trim())}`).catch(() => null);
      if (!live) return;
      setItems(response?.ok ? (await response.json()).data.candidates : []);
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  async function add(item: Candidate) {
    const key = item.productId ?? item.savedItemId ?? "";
    setAdding(key);
    const body = item.productId ? { productId: item.productId } : { savedItemId: item.savedItemId };
    const response = await api("/api/v1/online/listings", { method: "POST", body: JSON.stringify(body) }).catch(() => null);
    setAdding(null);
    if (!response?.ok) return toast.push(await failure(response, errors("generic")), "danger");
    toast.push(t("added", { name: item.name }), "success");
    setItems((current) => current?.filter((entry) => (entry.productId ?? entry.savedItemId) !== key) ?? null);
    onAdded();
  }

  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())} title={t("title")}>
      <div className="space-y-4" data-testid="online-picker">
        <Input aria-label={t("search")} placeholder={t("search")} value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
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
                <Button size="sm" variant="secondary" disabled={adding === key} onClick={() => void add(item)} aria-label={t("addOne", { name: item.name })}>
                  {t("add")}
                </Button>
              </li>
            );
          })}
        </ul>
        <Button variant="outline" className="w-full" onClick={onClose}>
          {t("done")}
        </Button>
      </div>
    </Sheet>
  );
}
