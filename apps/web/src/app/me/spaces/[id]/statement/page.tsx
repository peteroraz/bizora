"use client";

import type { BookStatement } from "@bizora/contracts";
import { Button, Skeleton } from "@bizora/ui";
import { ArrowLeft, Printer } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useEffect, useState } from "react";
import { api } from "../../../../../lib/api";
import { BookMissing } from "../book-setup";
import { useRecordText } from "../records/shared";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A book's statement for a period, made to print or save as a PDF (ADR-123): the balance brought forward, each record
 * that stands with a running balance, and the closing balance. Only people who may download the book's records see it.
 */
export default function BookStatementPage() {
  return (
    <Suspense>
      <StatementLoader />
    </Suspense>
  );
}

function StatementLoader() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const from = search.get("from") ?? "";
  const to = search.get("to") ?? "";
  const t = useTranslations("me.statement");
  const [statement, setStatement] = useState<BookStatement | null | "missing">(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const query = new URLSearchParams();
    if (DAY.test(from)) query.set("from", from);
    if (DAY.test(to)) query.set("to", to);
    void (async () => {
      const response = await api(`/api/v1/books/${id}/statement?${query.toString()}`).catch(() => null);
      if (response?.status === 404) return setStatement("missing");
      const payload = await response?.json().catch(() => null);
      if (!response?.ok) {
        setProblem(response?.status === 403 ? t("notAllowed") : payload?.error?.code === "TOO_MANY_RECORDS" ? t("tooMany") : t("failed"));
        return;
      }
      setStatement(payload.data as BookStatement);
    })();
  }, [id, from, to, t]);

  const back = (
    <Link href={`/me/spaces/${id}/reports`} className="inline-flex items-center gap-1 text-sm font-medium text-primary print:hidden">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("back")}
    </Link>
  );
  if (statement === "missing") return <BookMissing />;
  if (problem)
    return (
      <>
        {back}
        <p className="rounded-card border border-warning bg-warning-bg px-4 py-3 text-sm text-warning" role="alert" data-testid="statement-problem">
          {problem}
        </p>
      </>
    );
  if (statement === null)
    return (
      <>
        {back}
        <Skeleton className="h-60 w-full" />
      </>
    );
  return (
    <>
      {back}
      <Statement statement={statement} />
    </>
  );
}

function Statement({ statement }: { statement: BookStatement }) {
  const t = useTranslations("me.statement");
  const kinds = useTranslations("me.records.kinds");
  const { money, day } = useRecordText(statement.book.currency);
  const { from, to } = statement.period;
  const period = from && to ? t("periodBetween", { from: day(from), to: day(to) }) : from ? t("periodFrom", { from: day(from) }) : to ? t("periodTo", { to: day(to) }) : t("periodAll");

  return (
    <article className="space-y-4 rounded-card border border-border bg-card p-4 print:border-0 print:p-0" data-testid="statement">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="break-words text-xl font-semibold">{t("title", { book: statement.book.name })}</h1>
          <p className="text-sm text-muted">{period}</p>
          {statement.book.owner ? <p className="text-sm text-muted">{t("keptBy", { name: statement.book.owner })}</p> : null}
          <p className="text-sm text-muted">{t("madeOn", { day: day(statement.madeOn) })}</p>
        </div>
        <Button type="button" onClick={() => window.print()} className="print:hidden" data-testid="statement-print">
          <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
          {t("print")}
        </Button>
      </header>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Figure label={t("opening")} value={money(statement.opening)} testId="statement-opening" />
        <Figure label={t("received")} value={money(statement.received)} />
        <Figure label={t("paidOut")} value={money(statement.paidOut)} />
        <Figure label={t("closing")} value={money(statement.closing)} testId="statement-closing" strong />
      </dl>

      {statement.lines.length === 0 ? (
        <p className="text-sm text-muted">{t("empty")}</p>
      ) : (
        <>
          {/* On a phone each record is a short block; on paper and wide screens, one table row each. */}
          <ul className="divide-y divide-border sm:hidden print:hidden" data-testid="statement-list">
            {statement.lines.map((line) => (
              <li key={line.id} className="space-y-0.5 py-2 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 break-words font-medium">
                    {kinds(line.type)}
                    {line.person ? ` · ${line.person}` : ""}
                  </span>
                  <span className={`shrink-0 tabular-nums ${line.received ? "text-success" : ""}`}>{line.received ? `+${money(line.received)}` : `−${money(line.paidOut ?? "0")}`}</span>
                </div>
                <div className="flex items-baseline justify-between gap-3 text-xs text-muted">
                  <span className="min-w-0 break-words">{[day(line.day), line.category, line.reference, line.note].filter(Boolean).join(" · ")}</span>
                  <span className="shrink-0 tabular-nums">{t("balanceShort", { amount: money(line.balance) })}</span>
                </div>
              </li>
            ))}
          </ul>
          <table className="hidden w-full text-sm sm:table print:table" data-testid="statement-table">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="py-1.5 pr-2 font-medium">{t("date")}</th>
                <th className="py-1.5 pr-2 font-medium">{t("details")}</th>
                <th className="py-1.5 pr-2 text-right font-medium">{t("in")}</th>
                <th className="py-1.5 pr-2 text-right font-medium">{t("out")}</th>
                <th className="py-1.5 text-right font-medium">{t("balance")}</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border">
                <td className="py-1.5 pr-2" />
                <td className="py-1.5 pr-2 italic">{t("broughtForward")}</td>
                <td />
                <td />
                <td className="py-1.5 text-right tabular-nums">{money(statement.opening)}</td>
              </tr>
              {statement.lines.map((line) => (
                <tr key={line.id} className="break-inside-avoid border-b border-border align-top">
                  <td className="whitespace-nowrap py-1.5 pr-2">{day(line.day)}</td>
                  <td className="py-1.5 pr-2">
                    <span className="font-medium">{kinds(line.type)}</span>
                    {line.person ? ` · ${line.person}` : ""}
                    {line.category || line.reference || line.note ? <span className="block text-xs text-muted">{[line.category, line.reference, line.note].filter(Boolean).join(" · ")}</span> : null}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{line.received ? money(line.received) : ""}</td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{line.paidOut ? money(line.paidOut) : ""}</td>
                  <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{money(line.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td className="py-2 pr-2" />
                <td className="py-2 pr-2">{t("closing")}</td>
                <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums">{money(statement.received)}</td>
                <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums">{money(statement.paidOut)}</td>
                <td className="whitespace-nowrap py-2 text-right tabular-nums">{money(statement.closing)}</td>
              </tr>
            </tfoot>
          </table>
        </>
      )}
      <p className="text-xs text-muted">{t("footnote", { count: statement.lines.length })}</p>
    </article>
  );
}

function Figure({ label, value, strong = false, testId }: { label: string; value: string; strong?: boolean; testId?: string }) {
  return (
    <div className="rounded-control border border-border p-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`break-words tabular-nums ${strong ? "font-semibold" : ""}`} data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}
