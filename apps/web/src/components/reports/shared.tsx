"use client";

import { Button } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { api } from "../../lib/api";

export type Period = "week" | "month" | "year";
export const PERIODS: Period[] = ["week", "month", "year"];

/** Moves a day by one week, month or year. */
export function shift(day: string, period: Period, by: number) {
  const date = new Date(`${day}T00:00:00Z`);
  if (period === "week") date.setUTCDate(date.getUTCDate() + 7 * by);
  else if (period === "month") date.setUTCMonth(date.getUTCMonth() + by, 1);
  else date.setUTCFullYear(date.getUTCFullYear() + by, 0, 1);
  return date.toISOString().slice(0, 10);
}

export function periodTitle(period: Period, from: string, to: string, locale: string) {
  const at = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
  if (period === "year") return from.slice(0, 4);
  if (period === "month") return at(from, { month: "long", year: "numeric" });
  return `${at(from, { day: "numeric", month: "short" })} – ${at(to, { day: "numeric", month: "short", year: "numeric" })}`;
}

export function dayTitle(day: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

/** Week, month or year, and earlier or later. */
export function PeriodPicker({ period, title, atLatest, onPeriod, onMove }: { period: Period; title: string; atLatest: boolean; onPeriod: (period: Period) => void; onMove: (by: number) => void }) {
  const t = useTranslations("reports");
  return (
    <div className="flex flex-wrap items-center gap-3 print:hidden">
      <div className="flex gap-2" role="tablist" aria-label={t("periodLabel")}>
        {PERIODS.map((option) => (
          <button
            key={option}
            type="button"
            role="tab"
            aria-selected={period === option}
            className={`min-h-11 rounded-control border px-4 text-sm font-medium ${period === option ? "border-primary bg-primary text-primary-fg" : "border-border"}`}
            onClick={() => onPeriod(option)}
          >
            {t(`periods.${option}`)}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" aria-label={t("earlier")} onClick={() => onMove(-1)}>
          ‹
        </Button>
        <p className="min-w-40 text-center font-semibold" data-testid="report-period">
          {title}
        </p>
        <Button type="button" variant="outline" aria-label={t("later")} disabled={atLatest} onClick={() => onMove(1)}>
          ›
        </Button>
      </div>
    </div>
  );
}

/** A label and an amount on one line; a total is drawn heavier with a line above. */
export function Line({ label, value, before, strong = false, indent = false, testId }: { label: ReactNode; value: string; before?: string; strong?: boolean; indent?: boolean; testId?: string }) {
  return (
    <div className={`grid gap-3 py-1.5 ${before === undefined ? "grid-cols-[1fr_auto]" : "grid-cols-[1fr_auto_auto]"} ${strong ? "border-t border-border font-semibold" : ""}`} data-testid={testId}>
      <dt className={indent ? "pl-4 text-muted" : undefined}>{label}</dt>
      <dd className="text-right tabular-nums">{value}</dd>
      {before === undefined ? null : <dd className="w-28 text-right tabular-nums text-muted">{before}</dd>}
    </div>
  );
}

/** Download a report as a spreadsheet, or print it (which also saves it as a PDF). */
export function ReportActions({ csvPath, fileName }: { csvPath: string; fileName: string }) {
  const t = useTranslations("reports");
  async function download() {
    const response = await api(csvPath).catch(() => null);
    if (!response?.ok) return;
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <Button type="button" variant="outline" onClick={() => void download()} data-testid="report-download">
        {t("download")}
      </Button>
      <Button type="button" variant="outline" onClick={() => window.print()} data-testid="report-print">
        {t("print")}
      </Button>
    </div>
  );
}

/** A report that is part of paid plans, explained, with the way to upgrade. */
export function PaidPlanOnly({ report }: { report: string }) {
  const t = useTranslations("reports");
  return (
    <div className="space-y-3 rounded-card border border-border p-4" data-testid="report-locked">
      <p className="font-semibold">{t("locked.title")}</p>
      <p className="text-sm text-muted">{t(`locked.${report}`)}</p>
      <Link href="/app/settings?tab=plan" className="inline-flex min-h-11 items-center rounded-control bg-primary px-4 text-sm font-medium text-primary-fg">
        {t("locked.upgrade")}
      </Link>
    </div>
  );
}

/** A report that covers the whole business, opened by someone tied to one shop. */
export function WholeBusinessOnly() {
  const t = useTranslations("reports");
  return (
    <p className="rounded-card border border-border p-4 text-sm text-muted" data-testid="report-whole-business">
      {t("wholeBusinessOnly")}
    </p>
  );
}

export type Shop = { id: string; name: string };

/** All shops, or one. */
export function ShopPicker({ shops, value, onChange }: { shops: Shop[]; value: string; onChange: (value: string) => void }) {
  const t = useTranslations("reports");
  if (shops.length < 2) return null;
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm print:hidden">
      {t("shop")}
      <select className="h-11 rounded-control border border-border bg-input px-2" value={value} onChange={(event) => onChange(event.target.value)} data-testid="report-shop">
        <option value="">{t("allShops")}</option>
        {shops.map((shop) => (
          <option key={shop.id} value={shop.id}>
            {shop.name}
          </option>
        ))}
      </select>
    </label>
  );
}
