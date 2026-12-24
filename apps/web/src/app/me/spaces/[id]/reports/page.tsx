"use client";

import type { BookReport } from "@bizora/contracts";
import { Button, buttonVariants, Card, Skeleton } from "@bizora/ui";
import { Download, FileText, Printer } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { PeriodPicker, periodTitle, shift, type Period } from "../../../../../components/reports/shared";
import { api } from "../../../../../lib/api";
import { BookHeader, BookMissing, type Book, useBook } from "../book-setup";
import { useRecordText } from "../records/shared";

/** Today on this phone, as YYYY-MM-DD. */
const today = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** The first and last day of the week (Monday first), month or year holding `day`. */
function bounds(period: Period, day: string) {
  const date = new Date(`${day}T00:00:00Z`);
  const iso = (value: Date) => value.toISOString().slice(0, 10);
  if (period === "week") {
    const monday = new Date(date);
    monday.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    return { from: iso(monday), to: iso(sunday) };
  }
  if (period === "month") return { from: iso(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))), to: iso(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))) };
  return { from: `${date.getUTCFullYear()}-01-01`, to: `${date.getUTCFullYear()}-12-31` };
}

/** Saves a small download the browser fetched, with the name the server gave it. Returns an error code, or "" when saved. */
async function save(path: string, fallback: string) {
  const response = await api(path).catch(() => null);
  if (!response?.ok) {
    const payload = await response?.json().catch(() => null);
    return (payload?.error?.code as string | undefined) ?? "FAILED";
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? fallback;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "";
}

/**
 * Hands a large download (the receipts ZIP) straight to the browser, so it streams to disk instead of filling the
 * phone's memory. A quick call first asks "Confirm it's you" (ADR-126) and renews the sign-in if it has run out,
 * since the browser's own request can do neither.
 */
async function stream(check: string, path: string) {
  const response = await api(check, { method: "POST", body: "{}" }).catch(() => null);
  if (!response?.ok) {
    const payload = await response?.json().catch(() => null);
    return (payload?.error?.code as string | undefined) ?? "FAILED";
  }
  const link = document.createElement("a");
  link.href = path;
  link.download = "";
  link.click();
  return "";
}

/** A book's reports and downloads (ADR-123): a period's totals, by category, month and person, and what is owed. */
export default function BookReportsPage() {
  const { id } = useParams<{ id: string }>();
  const { loaded } = useBook(id);
  if (loaded === null) return <Skeleton className="h-40 w-full" />;
  if (loaded === "missing") return <BookMissing />;
  return <Reports book={loaded.book} />;
}

function Reports({ book }: { book: Book }) {
  const t = useTranslations("me.reports");
  const { money } = useRecordText(book.currency);
  const locale = useFormatLocale();
  const [period, setPeriod] = useState<Period>("month");
  const [day, setDay] = useState(today);
  const [report, setReport] = useState<BookReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const range = bounds(period, day);
  const query = `from=${range.from}&to=${range.to}`;
  const atLatest = range.to >= today();

  const load = useCallback(async () => {
    setFailed(false);
    const response = await api(`/api/v1/books/${book.id}/report?${query}`).catch(() => null);
    if (!response?.ok) {
      setFailed(true);
      return;
    }
    setReport((await response.json()).data as BookReport);
  }, [book.id, query]);
  useEffect(() => {
    void load();
  }, [load]);

  async function download(what: "csv" | "zip") {
    setDownloading(what);
    setNotice(null);
    const code =
      what === "csv"
        ? await save(`/api/v1/books/${book.id}/export.csv?${query}`, "records.csv")
        : await stream("/api/v1/auth/screen-lock/confirmed", `/api/v1/books/${book.id}/receipts.zip?${query}`);
    setDownloading(null);
    if (code === "NOTHING_TO_DOWNLOAD") setNotice(t("noReceipts"));
    else if (code === "TOO_MANY_RECEIPTS") setNotice(t("tooManyReceipts"));
    else if (code === "CONFIRM_ITS_YOU") setNotice(t("confirmToDownload"));
    else if (code !== "") setNotice(t("downloadFailed"));
  }

  const exports = book.permissions.includes("book.export");
  const biggest = report ? report.byCategory.reduce((max, row) => (BigInt(row.moneyOut) > max ? BigInt(row.moneyOut) : max), 0n) : 0n;

  return (
    <>
      <BookHeader book={book} back={{ href: `/me/spaces/${book.id}`, label: t("back") }} />
      <h2 className="text-xl font-semibold">{t("title")}</h2>
      <PeriodPicker period={period} title={periodTitle(period, range.from, range.to, locale)} atLatest={atLatest} onPeriod={(next) => setPeriod(next)} onMove={(by) => setDay(shift(range.from, period, by))} />
      {failed ? (
        <p className="text-sm text-danger" role="alert">
          {t("failed")}
        </p>
      ) : null}
      {report === null ? (
        failed ? null : <Skeleton className="h-40 w-full" />
      ) : (
        <>
          <Card className="space-y-1" data-testid="report-totals">
            <h3 className="font-semibold">{t("totals")}</h3>
            <dl className="divide-y divide-border">
              <Row label={t("moneyIn")} value={money(report.totals.moneyIn)} testId="report-in" />
              <Row label={t("moneyOut")} value={money(report.totals.moneyOut)} testId="report-out" />
              <Row label={t("difference")} value={money(report.totals.difference)} testId="report-difference" strong />
              {report.totals.lent !== "0" ? <Row label={t("lent")} value={money(report.totals.lent)} /> : null}
              {report.totals.paidBackToYou !== "0" ? <Row label={t("paidBackToYou")} value={money(report.totals.paidBackToYou)} /> : null}
              {report.totals.borrowed !== "0" ? <Row label={t("borrowed")} value={money(report.totals.borrowed)} /> : null}
              {report.totals.youPaidBack !== "0" ? <Row label={t("youPaidBack")} value={money(report.totals.youPaidBack)} /> : null}
            </dl>
            <p className="text-xs text-muted">{t("records", { count: report.totals.records })}</p>
          </Card>

          {report.owed.owedToYou !== "0" || report.owed.youOwe !== "0" ? (
            <Card className="space-y-1" data-testid="report-owed">
              <h3 className="font-semibold">{t("owedTitle")}</h3>
              <p className="text-xs text-muted">{t("owedLead")}</p>
              <dl className="divide-y divide-border">
                <Row label={t("owedToYou")} value={money(report.owed.owedToYou)} testId="report-owed-to-you" />
                {report.owed.overdueToYou !== "0" ? <Row label={t("overdue")} value={money(report.owed.overdueToYou)} warn testId="report-overdue-to-you" /> : null}
                <Row label={t("youOwe")} value={money(report.owed.youOwe)} testId="report-you-owe" />
                {report.owed.overdueYouOwe !== "0" ? <Row label={t("overdue")} value={money(report.owed.overdueYouOwe)} warn /> : null}
              </dl>
            </Card>
          ) : null}

          {report.byCategory.length > 0 ? (
            <Card className="space-y-2" data-testid="report-categories">
              <h3 className="font-semibold">{t("byCategory")}</h3>
              <ul className="space-y-3">
                {report.byCategory.map((row) => (
                  <li key={row.categoryId ?? "none"} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="min-w-0 break-words">{row.name ?? t("noCategory")}</span>
                      <span className="shrink-0 text-right tabular-nums">
                        {row.moneyOut !== "0" ? money(row.moneyOut) : null}
                        {row.moneyIn !== "0" ? <span className="block text-success">+{money(row.moneyIn)}</span> : null}
                      </span>
                    </div>
                    {biggest > 0n && row.moneyOut !== "0" ? (
                      <div className="h-2 rounded-full bg-secondary" aria-hidden="true">
                        <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.max(2, Number((BigInt(row.moneyOut) * 100n) / biggest))}%` }} />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {report.byMonth.length > 1 ? (
            <Card className="space-y-2" data-testid="report-months">
              <h3 className="font-semibold">{t("byMonth")}</h3>
              <div className="grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1 text-sm">
                <span className="text-xs text-muted">{t("month")}</span>
                <span className="text-right text-xs text-muted">{t("in")}</span>
                <span className="text-right text-xs text-muted">{t("out")}</span>
                {report.byMonth.map((row) => (
                  <MonthRow key={row.month} month={row.month} moneyIn={money(row.moneyIn)} moneyOut={money(row.moneyOut)} locale={locale} />
                ))}
              </div>
            </Card>
          ) : null}

          {report.byPerson.length > 0 ? (
            <Card className="space-y-2" data-testid="report-people">
              <h3 className="font-semibold">{t("byPerson")}</h3>
              <ul className="divide-y divide-border">
                {report.byPerson.map((row) => (
                  <li key={row.personId} className="flex items-start justify-between gap-3 py-2 text-sm">
                    <span className="min-w-0 break-words font-medium">{row.name}</span>
                    <span className="shrink-0 space-y-0.5 text-right tabular-nums">
                      {row.moneyIn !== "0" ? <span className="block">{t("personIn", { amount: money(row.moneyIn) })}</span> : null}
                      {row.moneyOut !== "0" ? <span className="block">{t("personOut", { amount: money(row.moneyOut) })}</span> : null}
                      {row.owedToYou !== "0" ? <span className="block text-success">{t("personOwesYou", { amount: money(row.owedToYou) })}</span> : null}
                      {row.youOwe !== "0" ? <span className="block text-warning">{t("youOwePerson", { amount: money(row.youOwe) })}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {report.confirmations.waiting + report.confirmations.answered > 0 ? (
            <Card className="space-y-1">
              <h3 className="font-semibold">{t("confirmations")}</h3>
              <p className="text-sm">{t("confirmationsLine", { waiting: report.confirmations.waiting, answered: report.confirmations.answered })}</p>
            </Card>
          ) : null}
        </>
      )}

      {exports ? (
        <Card className="space-y-3" data-testid="report-downloads">
          <div>
            <h3 className="font-semibold">{t("downloads")}</h3>
            <p className="text-sm text-muted">{t("downloadsLead", { period: periodTitle(period, range.from, range.to, locale) })}</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <Button type="button" variant="outline" className="w-full justify-center" disabled={downloading !== null} onClick={() => void download("csv")} data-testid="download-csv">
              <Download className="mr-2 h-4 w-4" aria-hidden="true" />
              {t("csv")}
            </Button>
            <Link href={`/me/spaces/${book.id}/statement?${query}`} className={`${buttonVariants({ variant: "outline" })} w-full justify-center`} data-testid="open-statement">
              <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
              {t("statement")}
            </Link>
            <Button
              type="button"
              variant="outline"
              className="w-full justify-center"
              disabled={downloading !== null || !report || report.receipts.files === 0 || !report.receipts.fitsOneDownload}
              onClick={() => void download("zip")}
              data-testid="download-zip"
            >
              <FileText className="mr-2 h-4 w-4" aria-hidden="true" />
              {t("zip")}
            </Button>
          </div>
          {report ? (
            <p className="text-sm text-muted" data-testid="receipts-count">
              {report.receipts.files === 0 ? t("noReceipts") : report.receipts.fitsOneDownload ? t("receiptsCount", { count: report.receipts.files, size: size(report.receipts.bytes) }) : t("tooManyReceipts")}
            </p>
          ) : null}
          {downloading ? <p className="text-sm text-muted">{t("preparing")}</p> : null}
          {notice ? (
            <p className="text-sm text-warning" role="status" data-testid="download-notice">
              {notice}
            </p>
          ) : null}
        </Card>
      ) : null}
    </>
  );
}

/** A file size in plain words: 820 KB, 14.2 MB. */
function size(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function Row({ label, value, strong = false, warn = false, testId }: { label: string; value: string; strong?: boolean; warn?: boolean; testId?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <dt className={`${strong ? "text-sm font-medium" : "text-sm text-muted"} ${warn ? "pl-4 text-warning" : ""}`}>{label}</dt>
      <dd className={`min-w-0 break-words text-right tabular-nums ${strong ? "font-semibold" : ""} ${warn ? "text-warning" : ""}`} data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

function MonthRow({ month, moneyIn, moneyOut, locale }: { month: string; moneyIn: string; moneyOut: string; locale: string }) {
  const label = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
  return (
    <>
      <span>{label}</span>
      <span className="text-right tabular-nums">{moneyIn}</span>
      <span className="text-right tabular-nums">{moneyOut}</span>
    </>
  );
}
