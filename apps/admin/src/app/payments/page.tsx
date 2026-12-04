"use client";

import { Badge, Card, FormField, Input, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { adminApi } from "@/lib/admin-api";
import { day } from "@/lib/format";
import { amount } from "@/lib/money";

type Plan = { tenantId: string; business: string; plan: string; source: "payment" | "free_time"; endsOn: string; daysLeft: number; endedEarly: boolean };
type Ending = { days: number; ending: Plan[]; ended: Plan[] };
type Report = {
  from: string;
  to: string;
  currency: string;
  totalMinor: string;
  months: { month: string; count: number; totalMinor: string; voided: number }[];
  items: { id: string; reference: string; tenantId: string; business: string; amountMinor: string; currency: string; method: string; bankReference: string | null; paidOn: string; recordedBy: string | null; voided: boolean; voidReason: string | null; plan: string | null }[];
};

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthText = (month: string) => {
  const [year, value] = month.split("-").map(Number);
  return `${MONTH_NAMES[(value ?? 1) - 1]} ${year}`;
};
function thisMonth(shift = 0) {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + shift, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function PlanList({ rows, empty, ended }: { rows: Plan[]; empty: string; ended?: boolean }) {
  const t = useTranslations("payments");
  if (rows.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => (
        <li key={`${row.tenantId}-${row.endsOn}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid={ended ? "plan-ended-row" : "plan-ending-row"}>
          <span>
            <Link href={`/businesses/${row.tenantId}`} className="font-medium text-primary underline-offset-2 hover:underline">
              {row.business}
            </Link>{" "}
            · {row.plan}
            {row.source === "free_time" ? ` (${t("freeTime")})` : ""}
          </span>
          <span className="flex items-center gap-2 tabular-nums">
            {day(row.endsOn)}
            {ended ? (
              <Badge tone="neutral">{row.endedEarly ? t("endedEarly") : t("endedAgo", { count: -row.daysLeft })}</Badge>
            ) : (
              <Badge tone={row.daysLeft <= 3 ? "warning" : "info"}>{t("daysLeft", { count: row.daysLeft })}</Badge>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Plans ending soon and money received (ADR-089). Finance and super admins. */
export default function PaymentsPage() {
  const t = useTranslations("payments");
  const [ending, setEnding] = useState<Ending | null>(null);
  const [range, setRange] = useState({ from: thisMonth(-11), to: thisMonth() });
  const [report, setReport] = useState<Report | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setProblem(null);
    try {
      setReport(await adminApi<Report>(`/billing/payments?from=${range.from}&to=${range.to}`));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : t("failed"));
    }
  }, [range, t]);

  useEffect(() => {
    void adminApi<Ending>("/billing/ending-soon?days=14").then(setEnding);
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  return (
    <div className="space-y-6" data-testid="payments-page">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="max-w-2xl text-sm text-muted">{t("lead")}</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-2">
          <h2 className="text-lg font-semibold">{t("endingTitle")}</h2>
          <p className="text-sm text-muted">{t("endingLead")}</p>
          {ending ? <PlanList rows={ending.ending} empty={t("endingEmpty")} /> : <Skeleton className="h-20" />}
        </Card>
        <Card className="space-y-2">
          <h2 className="text-lg font-semibold">{t("endedTitle")}</h2>
          <p className="text-sm text-muted">{t("endedLead")}</p>
          {ending ? <PlanList rows={ending.ended} empty={t("endedEmpty")} ended /> : <Skeleton className="h-20" />}
        </Card>
      </div>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{t("receivedTitle")}</h2>
            {report ? (
              <p className="text-sm text-muted" data-testid="payments-total">
                {t("receivedTotal", { total: amount(report.totalMinor, report.currency), from: monthText(report.from), to: monthText(report.to) })}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FormField id="payments-from" label={t("from")}>
              <Input id="payments-from" type="month" value={range.from} max={range.to} onChange={(event) => event.target.value && setRange({ ...range, from: event.target.value })} />
            </FormField>
            <FormField id="payments-to" label={t("to")}>
              <Input id="payments-to" type="month" value={range.to} min={range.from} onChange={(event) => event.target.value && setRange({ ...range, to: event.target.value })} />
            </FormField>
            <a
              className="inline-flex min-h-10 items-center rounded-control border border-border px-3 text-sm font-medium text-primary"
              href={`/api/admin/v1/billing/payments.csv?from=${range.from}&to=${range.to}`}
              data-testid="payments-csv"
            >
              {t("download")}
            </a>
          </div>
        </div>
        {problem ? <p className="text-sm text-danger">{problem}</p> : null}
        {report === null ? (
          <Skeleton className="h-40" />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("columns.month")}</TableHead>
                  <TableHead className="text-right">{t("columns.payments")}</TableHead>
                  <TableHead className="text-right">{t("columns.received")}</TableHead>
                  <TableHead className="text-right">{t("columns.voided")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.months.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-sm text-muted">
                      {t("none")}
                    </TableCell>
                  </TableRow>
                ) : (
                  report.months.map((row) => (
                    <TableRow key={row.month} data-testid={`month-${row.month}`}>
                      <TableCell>{monthText(row.month)}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.count}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{amount(row.totalMinor, report.currency)}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted">{row.voided}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
            {report.items.length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("columns.payment")}</TableHead>
                    <TableHead>{t("columns.business")}</TableHead>
                    <TableHead>{t("columns.plan")}</TableHead>
                    <TableHead className="text-right">{t("columns.amount")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="text-sm">
                        <p className={item.voided ? "line-through" : "font-medium"}>
                          {item.reference} · {day(item.paidOn)}
                        </p>
                        <p className="text-xs text-muted">
                          {t(`methods.${item.method}`)}
                          {item.bankReference ? ` · ${item.bankReference}` : ""}
                          {item.recordedBy ? ` · ${item.recordedBy}` : ""}
                        </p>
                        {item.voided ? <p className="text-xs text-danger">{t("voided", { reason: item.voidReason ?? "" })}</p> : null}
                      </TableCell>
                      <TableCell className="text-sm">
                        <Link href={`/businesses/${item.tenantId}`} className="text-primary underline-offset-2 hover:underline">
                          {item.business}
                        </Link>
                      </TableCell>
                      <TableCell className="text-sm">{item.plan ?? t("notUsed")}</TableCell>
                      <TableCell className="text-right tabular-nums">{amount(item.amountMinor, item.currency)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : null}
          </>
        )}
      </Card>
    </div>
  );
}
