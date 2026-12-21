"use client";

import { useFormatLocale } from "@/i18n/format-locale";
import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { formatCurrency, formatDay, formatWhen } from "@/i18n/format";

export type EntryKind = "in" | "out" | "lend" | "borrow" | "repay_in" | "repay_out";
export type BookLink = { bookId: string; bookName: string | null };
/** A record as the API shows it (ADR-114). Amounts are strings of minor units; never JavaScript numbers. */
export type Entry = {
  id: string;
  kind: EntryKind;
  amountMinor: string;
  currency: string;
  occurredAt: string;
  person: { id: string; name: string } | null;
  category: { id: string; name: string } | null;
  note: string | null;
  reference: string | null;
  dueOn: string | null;
  settlesEntryId: string | null;
  source: string;
  createdBy: string | null;
  createdAt: string;
  state: "live" | "corrected" | "removed" | "moved";
  cancelledAt: string | null;
  cancelReason: string | null;
  replacedById: string | null;
  replacesEntryId: string | null;
  wasAmountMinor: string | null;
  movedTo: BookLink | null;
  movedFrom: BookLink | null;
  outstandingMinor: string | null;
  /** Receipts kept unchanged on the record (ADR-116). */
  receipts: { id: string; contentType: string; originalName: string | null; bytes: number; uploadedBy: string | null }[];
};

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos";

/** Money, dates and record wording for the My Books record screens. */
export function useRecordText(currency: string) {
  const t = useTranslations("me.records");
  const locale = useFormatLocale();
  const money = useCallback((minor: string) => formatCurrency(BigInt(minor), currency, locale), [currency, locale]);
  const when = useCallback((iso: string) => formatWhen(iso, locale, zone()), [locale]);
  const day = useCallback((iso: string) => formatDay(iso, locale), [locale]);
  /** What happened to a record that no longer counts, in a few words. */
  const stateText = (entry: Entry) => {
    if (entry.state === "corrected") return t("states.corrected");
    if (entry.state === "removed") return t("states.removed");
    if (entry.state === "moved") return entry.movedTo?.bookName ? t("states.moved", { book: entry.movedTo.bookName }) : t("states.movedSomewhere");
    return null;
  };
  return { t, money, when, day, stateText };
}

/** Money coming to the person is shown with a plus, money leaving with a minus. */
export const comesIn = (kind: EntryKind) => kind === "in" || kind === "borrow" || kind === "repay_in";

/** Now, as a datetime-local value in the phone's own time. */
export function nowLocal() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** A saved time back into a datetime-local box, in the phone's own time. */
export function toLocal(iso: string) {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
