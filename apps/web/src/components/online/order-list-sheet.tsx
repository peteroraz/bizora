"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { Button, Dialog, FormField, Input } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";
import { shopPrice, whatsappHref } from "./item-text";
import { useOrderList } from "./order-list-store";
import type { OrderPay } from "./pay-gate";

const VIA = ["whatsapp", "facebook", "instagram", "tiktok", "linkedin", "copy", "more"];

/**
 * The customer's list, to change quantities and send to the business as one WhatsApp message (ADR-079). The total
 * shows only when every item has a price; the business confirms prices and delivery in the chat.
 *
 * ADR-092: the customer gives a name and phone, and the order is saved with a number (W-1001) before WhatsApp opens,
 * so the business has it even if the chat is lost, and staff make the sale from it. If saving fails, the customer can
 * still send the list on WhatsApp without a number.
 */
export default function OrderListSheet({ handle, business, whatsapp, currency, link, color, pay = null, onClose }: { handle: string; business: string; whatsapp: string; currency: string; link: string; color: string; pay?: OrderPay | null; onClose: () => void }) {
  const t = useTranslations("storefront.list");
  const locale = useFormatLocale();
  const list = useOrderList(handle);
  const priced = list.lines.every((line) => line.priceMinor !== null);
  const total = priced ? list.lines.reduce((sum, line) => sum + BigInt(line.priceMinor as string) * BigInt(line.quantity), 0n) : null;
  const opened = useRef(Date.now());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const [sentCode, setSentCode] = useState<string | null>(null);
  const lineText = (line: (typeof list.lines)[number]) =>
    line.priceMinor === null
      ? t("messageLine", { quantity: line.quantity, item: line.name })
      : t("messageLinePriced", { quantity: line.quantity, item: line.name, price: shopPrice(BigInt(line.priceMinor), currency, locale) });
  const message = (code: string | null) =>
    [
      t("messageHello", { business }),
      ...(code ? [t("messageCode", { code })] : []),
      ...list.lines.map(lineText),
      ...(total !== null ? [t("messageTotal", { total: shopPrice(total, currency, locale) })] : []),
      t("messageLink", { link }),
      // ADR-142: the shop's payment page, in the customer's own chat.
      ...(pay ? ["", pay.payLine] : []),
    ].join("\n");

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    setPhoneError(null);
    const via = new URLSearchParams(window.location.search).get("via");
    const body = {
      name: String(data.get("name") ?? ""),
      phone: String(data.get("phone") ?? ""),
      consent: data.get("consent") === "on",
      website: String(data.get("website") ?? ""),
      openedMs: Math.min(86_400_000, Date.now() - opened.current),
      lines: list.lines.map((line) => ({ item: line.slug, quantity: line.quantity })),
      ...(via && VIA.includes(via) ? { via } : {}),
    };
    const response = await fetch(`/api/v1/public/storefronts/${handle}/orders`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const payload = response ? await response.json().catch(() => null) : null;
    if (response?.ok) {
      const code = (payload?.data?.code as string | null) ?? null;
      const href = whatsappHref(whatsapp, message(code));
      setSentCode(code ?? "");
      list.clear();
      setPending(false);
      // WhatsApp opens in place of the page: a new window opened after waiting for the server is often blocked.
      window.location.assign(href);
      return;
    }
    setPending(false);
    const fields = (payload?.error?.fieldErrors ?? []) as { field?: string; message: string }[];
    const phoneProblem = fields.find((field) => field.field === "phone");
    if (phoneProblem) return setPhoneError(phoneProblem.message);
    // Anything else (no network, too many orders, the server): the list can still go on WhatsApp, without a number.
    setError(fields[0]?.message ?? payload?.error?.message ?? t("saveFailed"));
    if (!fields.length || (response && response.status >= 429)) setUnsaved(true);
  }

  if (sentCode !== null) {
    return (
      <Dialog open onOpenChange={(open) => (open ? undefined : onClose())} title={t("title")}>
        <div className="space-y-4" role="status" data-testid="order-list-sent">
          <p className="text-base">{sentCode ? t("sentCode", { code: sentCode, business }) : t("sentPlain", { business })}</p>
          <button type="button" onClick={onClose} className="inline-flex h-11 items-center rounded-control px-5 font-medium text-white" style={{ backgroundColor: color }}>
            {t("keepLooking")}
          </button>
        </div>
      </Dialog>
    );
  }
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
        <form onSubmit={(event) => void send(event)} className="space-y-3" data-testid="order-list-form">
          <p className="text-sm text-muted">{t("whoLead", { business })}</p>
          <FormField id="order-name" label={t("name")}>
            <Input id="order-name" name="name" required maxLength={120} autoComplete="name" />
          </FormField>
          <FormField id="order-phone" label={t("phone")} hint={t("phoneHint")} error={phoneError ?? undefined}>
            <Input id="order-phone" name="phone" type="tel" inputMode="tel" required maxLength={30} autoComplete="tel" />
          </FormField>
          {/* People never see this box; robots fill it in. */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
            <label htmlFor="order-website">{t("robot")}</label>
            <input id="order-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="consent" required className="mt-1" />
            <span>{t("consent", { business })}</span>
          </label>
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          {pay ? (
            <div className="space-y-1 rounded-card border border-border p-3 text-sm" data-testid="order-list-pay">
              <p className="font-medium">{pay.title}</p>
              <p>{[pay.account.bankName, pay.account.accountName].join(" · ")}</p>
              <p className="font-mono font-semibold tracking-wide">{pay.account.accountNumber}</p>
              <p className="text-xs text-muted">{pay.warning}</p>
            </div>
          ) : null}
          <button type="submit" disabled={pending || list.lines.length === 0} className="flex h-12 w-full items-center justify-center rounded-control font-semibold text-white disabled:opacity-70" style={{ backgroundColor: color }} data-testid="order-list-send">
            {pending ? t("sending") : t("send")}
          </button>
          {unsaved ? (
            <a href={whatsappHref(whatsapp, message(null))} target="_blank" rel="noreferrer" className="flex h-11 w-full items-center justify-center rounded-control border border-border text-sm font-medium" data-testid="order-list-send-unsaved">
              {t("sendUnsaved")}
            </a>
          ) : null}
        </form>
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
