"use client";

import type { PublicPaymentAccount } from "@bizora/contracts";
import { useEffect, useRef, useState } from "react";

/** The account and words the order list shows before it opens WhatsApp itself (ADR-142). */
export type OrderPay = { account: PublicPaymentAccount; title: string; warning: string; payLine: string };

type Texts = {
  title: string;
  lead: string;
  bank: string;
  name: string;
  number: string;
  copy: string;
  copied: string;
  warning: string;
  changed: string | null;
  continueLabel: string;
  cancel: string;
  /** The line added to the customer's first WhatsApp message, with the link to the shop's payment page. */
  payLine: string;
  /** A greeting for WhatsApp links that carry no message of their own. */
  hello: string;
};

/** A chat link to one phone number: https://wa.me/2348012345678, with or without ?text=. Share links (wa.me/?text=) aren't. */
export function isShopChat(href: string) {
  return /^https:\/\/wa\.me\/\d{6,}(?:[/?#]|$)/.test(href);
}

/** The chat link with the payment page's link added to the message, so it stays in the customer's own chat (ADR-142). */
export function withPayLine(href: string, payLine: string, hello: string) {
  const url = new URL(href);
  const text = url.searchParams.get("text");
  if (text?.includes(payLine)) return href;
  url.searchParams.set("text", `${text?.trim() ? text.trim() : hello}\n\n${payLine}`);
  return url.toString();
}

/**
 * ADR-142: before a customer opens the shop's WhatsApp, the storefront shows the one account the owner set in Bukzora,
 * and the customer's first message carries a link to it. A stranger who takes over the shop's WhatsApp line then can't
 * send another account without it looking wrong. One listener on the page catches every chat link on it: the contact
 * bar, the order list, the item pages. Without an account set, links open WhatsApp as before.
 */
export function PayGate({ account, texts, color }: { account: PublicPaymentAccount | null; texts: Texts; color: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!account) return;
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.dataset.payGate === "through" || !isShopChat(link.href)) return;
      event.preventDefault();
      setCopied(false);
      setTarget(withPayLine(link.href, texts.payLine, texts.hello));
      dialog.current?.showModal();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [account, texts.payLine, texts.hello]);

  if (!account) return null;
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-card border border-border bg-card p-0 text-fg shadow-lg backdrop:bg-black/50"
      aria-labelledby="pay-gate-title"
      data-testid="pay-gate"
      onClick={(event) => {
        if (event.target === dialog.current) close();
      }}
    >
      <div className="space-y-4 p-5">
        <div className="space-y-1">
          <h2 id="pay-gate-title" className="text-lg font-semibold">
            {texts.title}
          </h2>
          <p className="text-sm">{texts.lead}</p>
        </div>
        <dl className="space-y-1 rounded-card border border-border p-3 text-sm" data-testid="pay-gate-account">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{texts.bank}</dt>
            <dd className="text-right font-medium">{account.bankName}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{texts.name}</dt>
            <dd className="text-right font-medium">{account.accountName}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted">{texts.number}</dt>
            <dd className="text-right font-mono text-base font-semibold tracking-wide">{account.accountNumber}</dd>
          </div>
        </dl>
        <button
          type="button"
          className="text-sm font-medium text-primary underline-offset-2 hover:underline"
          onClick={() =>
            void navigator.clipboard
              ?.writeText(account.accountNumber)
              .then(() => setCopied(true))
              .catch(() => undefined)
          }
        >
          {copied ? texts.copied : texts.copy}
        </button>
        <p className="rounded-card bg-warning-bg p-3 text-sm">{texts.warning}</p>
        {texts.changed ? <p className="text-xs text-muted">{texts.changed}</p> : null}
        <div className="flex flex-col gap-2">
          <a
            href={target ?? "#"}
            target="_blank"
            rel="noreferrer"
            data-pay-gate="through"
            onClick={close}
            className="flex h-12 items-center justify-center rounded-control font-semibold text-white"
            style={{ backgroundColor: color }}
            data-testid="pay-gate-continue"
          >
            {texts.continueLabel}
          </a>
          <button type="button" onClick={close} className="flex h-11 items-center justify-center rounded-control border border-border text-sm font-medium">
            {texts.cancel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
