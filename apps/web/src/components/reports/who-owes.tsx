"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { Card } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatCurrency } from "../../i18n/format";
import { api } from "../../lib/api";
import { ReportActions } from "./shared";

type Ages = { notDueMinor: string; days1to30Minor: string; days31to60Minor: string; days61to90Minor: string; daysOver90Minor: string; noDateMinor: string; totalMinor: string; lateMinor: string };
type Row = Ages & { id: string; name: string };
type Report = { today: string; currency: string; customers: { rows: Row[]; totals: Ages }; suppliers: { rows: Row[]; totals: Ages } | null };

const COLUMNS = ["notDueMinor", "days1to30Minor", "days31to60Minor", "days61to90Minor", "daysOver90Minor", "noDateMinor"] as const;

/** How long people have owed (ADR-100): customers who owe you and what you owe suppliers, by how late it is. */
export function WhoOwes() {
  const t = useTranslations("reports");
  const a = useTranslations("reports.ageing");
  const locale = useFormatLocale();
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void api("/api/v1/reports/ageing")
      .then(async (response) => (response.ok ? setReport(((await response.json()) as { data: Report }).data) : setFailed(true)))
      .catch(() => setFailed(true));
  }, []);

  const money = (minor: string) => (report ? formatCurrency(BigInt(minor), report.currency, locale) : "");

  const table = (title: string, lead: string, part: { rows: Row[]; totals: Ages }, href: (id: string) => string, testId: string) => (
    <Card className="space-y-2" data-testid={testId}>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-xs text-muted">{lead}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <p className="text-sm">
          {a("total")} <span className="font-semibold tabular-nums">{money(part.totals.totalMinor)}</span>
        </p>
        <p className="text-sm">
          {a("late")} <span className={`font-semibold tabular-nums ${part.totals.lateMinor !== "0" ? "text-danger" : ""}`}>{money(part.totals.lateMinor)}</span>
        </p>
      </div>
      {part.rows.length === 0 ? (
        <p className="text-sm text-muted">{a("nobody")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 text-left font-medium">{a("name")}</th>
                {COLUMNS.map((column) => (
                  <th key={column} className="py-1 text-right font-medium">
                    {a(`columns.${column}`)}
                  </th>
                ))}
                <th className="py-1 text-right font-medium">{a("columns.totalMinor")}</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {part.rows.map((row) => (
                <tr key={row.id} className="border-t border-border">
                  <td className="py-1.5">
                    <Link href={href(row.id)} className="text-primary underline-offset-2 hover:underline">
                      {row.name}
                    </Link>
                  </td>
                  {COLUMNS.map((column) => (
                    <td key={column} className={`py-1.5 text-right ${row[column] === "0" ? "text-muted" : column.startsWith("days") ? "text-danger" : ""}`}>
                      {row[column] === "0" ? "–" : money(row[column])}
                    </td>
                  ))}
                  <td className="py-1.5 text-right font-medium">{money(row.totalMinor)}</td>
                </tr>
              ))}
              <tr className="border-t border-border font-semibold">
                <td className="py-1.5">{a("columns.totalMinor")}</td>
                {COLUMNS.map((column) => (
                  <td key={column} className="py-1.5 text-right">
                    {money(part.totals[column])}
                  </td>
                ))}
                <td className="py-1.5 text-right">{money(part.totals.totalMinor)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );

  return (
    <div className="space-y-4" data-testid="report-ageing">
      {failed ? (
        <p className="text-sm text-danger" role="alert">
          {t("failed")}
        </p>
      ) : null}
      {report ? (
        <>
          {table(a("customersTitle"), a("customersLead"), report.customers, (id) => `/app/debtors/${id}`, "ageing-customers")}
          {report.suppliers ? table(a("suppliersTitle"), a("suppliersLead"), report.suppliers, (id) => `/app/suppliers/${id}`, "ageing-suppliers") : null}
          <ReportActions csvPath="/api/v1/reports/ageing.csv" fileName={`bizora-who-owes-${report.today}.csv`} />
        </>
      ) : null}
    </div>
  );
}
