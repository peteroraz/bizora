"use client";

import { Button, Dialog } from "@bizora/ui";
import { useLocale, useTranslations } from "next-intl";
import { shopPrice, whatsappHref } from "./item-text";
import { useOrderList } from "./order-list-store";

/**
 * The customer's list, to change quantities and send to the business as one WhatsApp message (ADR-079). The total
 * shows only when every item has a price; the business confirms prices and delivery in the chat.
 */
export default function OrderListSheet({ handle, business, whatsapp, currency, link, color, onClose }: { handle: string; business: string; whatsapp: string; currency: string; link: string; color: string; onClose: () => void }) {
  const t = useTranslations("storefront.list");
  const locale = useLocale();
  const list = useOrderList(handle);
  const priced = list.lines.every((line) => line.priceMinor !== null);
  const total = priced ? list.lines.reduce((sum, line) => sum + BigInt(line.priceMinor as string) * BigInt(line.quantity), 0n) : null;
  const lineText = (line: (typeof list.lines)[number]) =>
    line.priceMinor === null
      ? t("messageLine", { quantity: line.quantity, item: line.name })
      : t("messageLinePriced", { quantity: line.quantity, item: line.name, price: shopPrice(BigInt(line.priceMinor), currency, locale) });
  const message = [
    t("messageHello", { business }),
    ...list.lines.map(lineText),
    ...(total !== null ? [t("messageTotal", { total: shopPrice(total, currency, locale) })] : []),
    t("messageLink", { link }),
  ].join("\n");
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())} title={t("title")} description={t("lead")}>
      <div className="space-y-4" data-testid="order-list">
        <ul className="divide-y divide-border">
          {list.lines.map((line) => (
            <li key={line.slug} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{line.name}</span>
                <span className="block text-sm tabular-nums text-muted">{line.priceMinor === null ? t("askPrice") : shopPrice(BigInt(line.priceMinor), currency, locale)}</span>
              </span>
              <span className="flex items-center gap-1">
                <button type="button" className="flex h-9 w-9 items-center justify-center rounded-control border border-border text-lg" aria-label={t("less", { item: line.name })} onClick={() => list.setQuantity(line.slug, line.quantity - 1)}>
                  −
                </button>
                <span className="min-w-8 text-center text-sm font-semibold tabular-nums">{line.quantity}</span>
                <button type="button" className="flex h-9 w-9 items-center justify-center rounded-control border border-border text-lg" aria-label={t("more", { item: line.name })} onClick={() => list.setQuantity(line.slug, line.quantity + 1)}>
                  +
                </button>
              </span>
            </li>
          ))}
        </ul>
        {total !== null ? (
          <p className="flex justify-between text-base font-semibold tabular-nums">
            <span>{t("total")}</span>
            <span>{shopPrice(total, currency, locale)}</span>
          </p>
        ) : (
          <p className="text-sm text-muted">{t("noTotal")}</p>
        )}
        <a href={whatsappHref(whatsapp, message)} target="_blank" rel="noreferrer" className="flex h-12 w-full items-center justify-center rounded-control font-semibold text-white" style={{ backgroundColor: color }} data-testid="order-list-send">
          {t("send")}
        </a>
        <div className="flex justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => list.clear()}>
            {t("clear")}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t("keepLooking")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
