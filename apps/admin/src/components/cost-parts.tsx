"use client";

import { COST_PERIODS, type CostActivityLine, type CostPeriod } from "@bizora/contracts";
import { Button, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { size } from "@/lib/format";
import { bucketLabel, usd, whole } from "@/lib/costs";

/** Day, week, month or year, and the day it ends on. */
export function PeriodPicker({ period, ending, onChange }: { period: CostPeriod; ending: string; onChange: (next: { period: CostPeriod; ending: string }) => void }) {
  const t = useTranslations("costs");
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex gap-1" role="group" aria-label={t("periodLabel")}>
        {COST_PERIODS.map((entry) => (
          <Button key={entry} type="button" size="sm" variant={period === entry ? "secondary" : "ghost"} aria-pressed={period === entry} onClick={() => onChange({ period: entry, ending })}>
            {t(`periods.${entry}`)}
          </Button>
        ))}
      </div>
      <label className="text-sm">
        <span className="block text-muted">{t("ending")}</span>
        <Input type="date" value={ending} onChange={(event) => event.target.value && onChange({ period, ending: event.target.value })} className="mt-1 w-44" />
      </label>
    </div>
  );
}

/**
 * The periods as bars, oldest first: each bar is the whole cost, and its dark part what Bukzora measured businesses
 * using. A table under the bars gives the same figures for screen readers and for reading exact amounts.
 */
export function CostBars({ period, series }: { period: CostPeriod; series: { start: string; totalMicros: string; measuredMicros: string }[] }) {
  const t = useTranslations("costs");
  const top = series.reduce((most, bucket) => (BigInt(bucket.totalMicros) > most ? BigInt(bucket.totalMicros) : most), 1n);
  const share = (micros: string) => Number((BigInt(micros) * 1000n) / top) / 10;
  return (
    <figure className="space-y-2" data-testid="cost-bars">
      <div className="flex h-40 items-end gap-1" aria-hidden="true">
        {series.map((bucket) => (
          <div key={bucket.start} className="flex h-full flex-1 flex-col justify-end" title={`${bucketLabel(period, bucket.start)}: ${usd(bucket.totalMicros)}`}>
            <div className="w-full rounded-t-sm bg-primary/25" style={{ height: `${Math.max(0, share(bucket.totalMicros) - share(bucket.measuredMicros))}%` }} />
            <div className="w-full bg-primary" style={{ height: `${share(bucket.measuredMicros)}%` }} />
          </div>
        ))}
      </div>
      <div className="flex gap-1 text-[10px] text-muted" aria-hidden="true">
        {series.map((bucket, index) => (
          <span key={bucket.start} className="flex-1 truncate text-center">
            {series.length <= 12 || index % 5 === series.length % 5 ? bucketLabel(period, bucket.start) : ""}
          </span>
        ))}
      </div>
      <figcaption className="flex flex-wrap gap-4 text-xs text-muted">
        <span className="flex items-center gap-1">
          <span className="inline-block h-3 w-3 rounded-sm bg-primary" /> {t("legendMeasured")}
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-3 w-3 rounded-sm bg-primary/25" /> {t("legendShared")}
        </span>
      </figcaption>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted">{t("seeFigures")}</summary>
        <Table className="mt-2">
          <TableHeader>
            <TableRow>
              <TableHead>{t(`periods.${period}`)}</TableHead>
              <TableHead className="text-right">{t("total")}</TableHead>
              <TableHead className="text-right">{t("measured")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {series.map((bucket) => (
              <TableRow key={bucket.start}>
                <TableCell>{bucketLabel(period, bucket.start)}</TableCell>
                <TableCell className="text-right tabular-nums">{usd(bucket.totalMicros)}</TableCell>
                <TableCell className="text-right tabular-nums">{usd(bucket.measuredMicros)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </details>
    </figure>
  );
}

/** What was measured, by activity and screen or kind, with the units each is priced by. */
export function ActivityTable({ lines }: { lines: CostActivityLine[] }) {
  const t = useTranslations("costs");
  if (lines.length === 0) return <p className="text-sm text-muted">{t("noActivity")}</p>;
  const units = (line: CostActivityLine) => {
    if (line.activity === "ai_read") {
      // ADR-119: the model's time is kept from 21 Dec 2026; earlier days have none.
      const ms = Number(line.serverMs);
      const values = { reads: whole(line.count), sent: whole(line.tokensIn), back: whole(line.tokensOut) };
      return ms > 0 && Number(line.count) > 0 ? t("units.aiSeconds", { ...values, seconds: (ms / 1000 / Number(line.count)).toFixed(1) }) : t("units.ai", values);
    }
    if (line.activity === "request") return t("units.request", { count: whole(line.count), seconds: whole(Math.round(Number(line.serverMs) / 1000)), size: size(Number(line.bytes)) });
    if (line.activity === "storage") return size(Number(line.bytes));
    return whole(line.count);
  };
  return (
    <Table data-testid="cost-activities">
      <TableHeader>
        <TableRow>
          <TableHead>{t("activity")}</TableHead>
          <TableHead>{t("used")}</TableHead>
          <TableHead className="text-right">{t("cost")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((line) => (
          <TableRow key={`${line.activity}-${line.detail}`}>
            <TableCell>
              <span className="font-medium">{t(`activities.${line.activity}`)}</span>
              {line.detail && line.activity !== "storage" ? <span className="text-muted"> · {line.detail.replace(/[_-]/g, " ")}</span> : null}
            </TableCell>
            <TableCell className="text-sm tabular-nums text-muted">{units(line)}</TableCell>
            <TableCell className="text-right tabular-nums">{usd(line.costMicros)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
