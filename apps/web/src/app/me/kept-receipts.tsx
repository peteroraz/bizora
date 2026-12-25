"use client";

import { Badge, Button, buttonVariants, Card } from "@bizora/ui";
import { FileText } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { type KeptReceipt, removeReceipt } from "../../lib/offline/books-receipts";
import { useMe } from "./me-context";

/**
 * Receipts kept on this phone with no network (ADR-128): waiting for the network, waiting to be read, ready to check,
 * or refused with the reason. Nothing is in the book until the person checks the record and saves it.
 */
export function KeptReceipts({ items, showBook = false }: { items: KeptReceipt[]; showBook?: boolean }) {
  const t = useTranslations("me.keptReceipts");
  const format = useFormatter();
  const me = useMe();
  const [confirming, setConfirming] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <section className="space-y-2" aria-labelledby="kept-receipts">
      <h2 id="kept-receipts" className="text-lg font-semibold">
        {t("title")}
      </h2>
      <p className="text-sm text-muted">{t("lead")}</p>
      <Card className="p-0">
        <ul className="divide-y divide-border" data-testid="kept-receipts">
          {items.map((item) => {
            const open = `/me/spaces/${item.spaceId}/records/new?from=kept&receipt=${item.id}`;
            return (
              <li key={item.id} className="space-y-2 px-4 py-3">
                <div className="flex items-start gap-3">
                  <FileText className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 space-y-1">
                    <span className="block truncate text-sm font-medium">{item.name}</span>
                    <span className="block text-xs text-muted">
                      {showBook ? `${item.bookName} · ` : ""}
                      {t("saved", { when: format.dateTime(new Date(item.savedAt), { dateStyle: "medium", timeStyle: "short" }) })}
                    </span>
                    {item.status === "waiting" ? <Badge>{t("waiting")}</Badge> : null}
                    {item.status === "uploaded" ? <Badge className="whitespace-normal">{item.reason?.message ? t("notReadYet", { reason: item.reason.message }) : t("uploaded")}</Badge> : null}
                    {item.status === "ready" ? <Badge tone="success">{t("ready")}</Badge> : null}
                    {item.status === "refused" ? (
                      <span className="block text-sm text-danger" role="alert">
                        {item.reason?.message ? t("refused", { reason: item.reason.message }) : t("refusedNoReason")}
                      </span>
                    ) : null}
                  </span>
                </div>
                {confirming === item.id ? (
                  <div className="space-y-2" role="group" aria-label={t("remove")}>
                    <p className="text-sm">{t("removeConfirm")}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="danger" onClick={() => void removeReceipt(me.user.id, item.id).then(() => setConfirming(null))}>
                        {t("removeYes")}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                        {t("removeNo")}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {item.status === "ready" ? (
                      <Link href={open} className={buttonVariants({ size: "sm" })}>
                        {t("check")}
                      </Link>
                    ) : null}
                    {item.status === "uploaded" ? (
                      <Link href={open} className={buttonVariants({ size: "sm", variant: "outline" })}>
                        {t("typeIt")}
                      </Link>
                    ) : null}
                    <Button size="sm" variant="ghost" onClick={() => setConfirming(item.id)}>
                      {t("remove")}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}
