"use client";

import type { CostPeriod } from "@bizora/contracts";
import { Card, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ActivityTable, CostBars, PeriodPicker } from "@/components/cost-parts";
import { adminApi } from "@/lib/admin-api";
import { useCan } from "@/lib/admin-context";
import { type CostOverview, lagosToday, usd, whole } from "@/lib/costs";
import { day, size } from "@/lib/format";

/**
 * What running Bukzora costs (ADR-093): the day, week, month or year chosen, the ones before it, Google's bill, other
 * services, and each business's share. Super admins, finance and operations.
 */
export default function CostsPage() {
  const t = useTranslations("costs");
  const canManage = useCan("costs.manage");
  const [choice, setChoice] = useState<{ period: CostPeriod; ending: string }>({ period: "month", ending: lagosToday() });
  const [data, setData] = useState<CostOverview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setProblem(null);
    adminApi<CostOverview>(`/costs?period=${choice.period}&ending=${choice.ending}`)
      .then(setData)
      .catch((error: unknown) => setProblem(error instanceof Error && error.message ? error.message : t("failed")));
  }, [choice, t]);

  const totals = data?.totals;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("title")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">{t("lead")}</p>
        </div>
        {canManage ? (
          <Link href="/costs/settings" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
            {t("settingsLink")}
          </Link>
        ) : null}
      </div>
      <PeriodPicker period={choice.period} ending={choice.ending} onChange={setChoice} />
      {problem ? (
        <p className="text-sm text-danger" role="alert">
          {problem}
        </p>
      ) : null}
      {!data || !totals ? (
        problem ? null : <Skeleton className="h-64" />
      ) : (
        <>
          <p className="text-sm text-muted">{t("range", { start: day(data.start), end: day(data.end) })}</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="cost-totals">
            <Figure label={t("total")} value={usd(totals.totalMicros)} strong />
            <Figure label={t("google")} value={totals.googleMicros === null ? usd((BigInt(totals.totalMicros) - BigInt(totals.otherMicros)).toString()) : usd(totals.googleMicros)} note={totals.googleMicros === null ? t("googleEstimated") : t("googleBilled")} />
            <Figure label={t("other")} value={usd(totals.otherMicros)} note={t("otherNote")} />
            <Figure label={t("measured")} value={usd(totals.measuredMicros)} note={t("measuredNote")} />
          </div>
          <Card className="p-4">
            <h2 className="mb-3 font-semibold">{t(`chartTitle.${data.period}`)}</h2>
            <CostBars period={data.period} series={data.series} />
          </Card>

          <Card className="p-4">
            <h2 className="font-semibold">{t("businessesTitle")}</h2>
            <p className="mb-3 mt-1 text-sm text-muted">{t("businessesLead")}</p>
            {data.businesses.length === 0 ? (
              <p className="text-sm text-muted">{t("noActivity")}</p>
            ) : (
              <Table data-testid="cost-businesses">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("business")}</TableHead>
                    <TableHead className="text-right">{t("aiReads")}</TableHead>
                    <TableHead className="text-right">{t("requests")}</TableHead>
                    <TableHead className="text-right">{t("stored")}</TableHead>
                    <TableHead className="text-right">{t("measured")}</TableHead>
                    <TableHead className="text-right">{t("shared")}</TableHead>
                    <TableHead className="text-right">{t("total")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.businesses.map((line) => (
                    <TableRow key={line.tenantId ?? line.kind} data-testid={`cost-line-${line.tenantId ?? line.kind}`}>
                      <TableCell>
                        {line.tenantId ? (
                          <Link href={`/costs/${line.tenantId}?period=${data.period}&ending=${data.ending}`} className="font-medium text-primary underline-offset-2 hover:underline">
                            {line.name}
                          </Link>
                        ) : line.kind === "my_books" ? (
                          <>
                            <span className="font-medium">{line.name}</span>
                            <Link href="/measures/my-books" className="block text-xs text-primary underline-offset-2 hover:underline">
                              {t("myBooksPerPerson")}
                            </Link>
                          </>
                        ) : (
                          <span className="text-muted">{line.name}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{whole(line.aiReads)}</TableCell>
                      <TableCell className="text-right tabular-nums">{whole(line.requests)}</TableCell>
                      <TableCell className="text-right tabular-nums">{size(Number(line.storedBytes))}</TableCell>
                      <TableCell className="text-right tabular-nums">{usd(line.measuredMicros)}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted">{usd(line.sharedMicros)}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{usd(line.totalMicros)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>

          <Card className="p-4">
            <h2 className="mb-3 font-semibold">{t("activitiesTitle")}</h2>
            <ActivityTable lines={data.activities} />
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h2 className="font-semibold">{t("googleTitle")}</h2>
              {data.google.length === 0 ? (
                <p className="mt-2 text-sm text-muted">{t("googleNone")}</p>
              ) : (
                <ul className="mt-2 divide-y divide-border text-sm" data-testid="cost-google">
                  {data.google.map((line) => (
                    <li key={`${line.service}-${line.currency}`} className="flex justify-between gap-3 py-2">
                      <span>{line.service}</span>
                      <span className="tabular-nums">{line.currency === "USD" ? usd(line.netMicros) : `${line.currency} ${usd(line.netMicros).replace("$", "")}`}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card className="p-4">
              <h2 className="font-semibold">{t("fixedTitle")}</h2>
              {data.fixed.length === 0 ? (
                <p className="mt-2 text-sm text-muted">{t("fixedNone")}</p>
              ) : (
                <ul className="mt-2 divide-y divide-border text-sm" data-testid="cost-fixed">
                  {data.fixed.map((item) => (
                    <li key={item.id} className="flex justify-between gap-3 py-2">
                      <span>
                        {item.name} <span className="text-muted">· {t("perMonth", { amount: usd(item.monthlyMicros) })}</span>
                      </span>
                      <span className="tabular-nums">{usd(item.inPeriodMicros)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Figure({ label, value, note, strong }: { label: string; value: string; note?: string; strong?: boolean }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className={`mt-1 tabular-nums ${strong ? "text-2xl font-semibold" : "text-xl font-medium"}`}>{value}</p>
      {note ? <p className="mt-1 text-xs text-muted">{note}</p> : null}
    </Card>
  );
}
