"use client";

import { Badge, Button, Card, EmptyState, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { adminApi } from "@/lib/admin-api";
import { when } from "@/lib/format";

type Report = {
  days: number;
  totals: { asked: number; sure: number; likely: number; unsure: number; helped: number; didNotHelp: number; businesses: number };
  articles: { articleId: string; asked: number; didNotHelp: number }[];
  missed: { id: string; question: string; articleId: string | null; confidence: string; helpful: boolean | null; role: string | null; page: string | null; business: string | null; askedAt: string }[];
};

const DAYS = [7, 30, 90] as const;

/**
 * What people asked Zora (ADR-096): how sure its answers were, which help articles answered, and each question it
 * could not answer or that did not help, so the missing help can be written in docs/help.
 */
export default function ZoraPage() {
  const t = useTranslations("zora");
  const [days, setDays] = useState<(typeof DAYS)[number]>(30);
  const [data, setData] = useState<Report | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setProblem(null);
    adminApi<Report>(`/zora?days=${days}`)
      .then(setData)
      .catch(() => setProblem(t("failed")));
  }, [days, t]);

  const share = (part: number) => (data && data.totals.asked ? `${Math.round((part / data.totals.asked) * 100)}%` : "0%");
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      <div className="flex gap-2" role="radiogroup" aria-label={t("period")}>
        {DAYS.map((choice) => (
          <Button key={choice} type="button" size="sm" role="radio" aria-checked={days === choice} variant={days === choice ? "primary" : "outline"} onClick={() => setDays(choice)}>
            {t("lastDays", { days: choice })}
          </Button>
        ))}
      </div>
      {problem ? (
        <p className="text-sm text-danger" role="alert">
          {problem}
        </p>
      ) : null}
      {!data && !problem ? <Skeleton className="h-40" /> : null}
      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-4" data-testid="zora-totals">
            {(
              [
                ["asked", data.totals.asked, t("askedNote", { businesses: data.totals.businesses })],
                ["sure", data.totals.sure, share(data.totals.sure)],
                ["unsure", data.totals.unsure, share(data.totals.unsure)],
                ["didNotHelp", data.totals.didNotHelp, t("helpedNote", { helped: data.totals.helped })],
              ] as const
            ).map(([key, value, note]) => (
              <Card key={key} className="p-4">
                <p className="text-sm text-muted">{t(`totals.${key}`)}</p>
                <p className="text-2xl font-semibold tabular-nums">{value}</p>
                <p className="text-xs text-muted">{note}</p>
              </Card>
            ))}
          </div>

          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">{t("missedTitle")}</h2>
            <p className="text-sm text-muted">{t("missedLead")}</p>
            {data.missed.length === 0 ? (
              <EmptyState title={t("missedNone")} description={t("missedNoneLead")} />
            ) : (
              <ul className="divide-y divide-border text-sm" data-testid="zora-missed">
                {data.missed.map((row) => (
                  <li key={row.id} className="space-y-1 py-2">
                    <p className="font-medium">{row.question}</p>
                    <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                      <Badge tone={row.helpful === false ? "danger" : "warning"}>{row.helpful === false ? t("didNotHelp") : t("notSure")}</Badge>
                      {row.articleId ? <span>{t("answeredWith", { article: row.articleId })}</span> : null}
                      <span>{[row.business, row.role, row.page, when(row.askedAt)].filter(Boolean).join(" · ")}</span>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">{t("articlesTitle")}</h2>
            {data.articles.length === 0 ? (
              <p className="text-sm text-muted">{t("articlesNone")}</p>
            ) : (
              <Table data-testid="zora-articles">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("article")}</TableHead>
                    <TableHead className="text-right">{t("asked")}</TableHead>
                    <TableHead className="text-right">{t("didNotHelp")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.articles.map((row) => (
                    <TableRow key={row.articleId}>
                      <TableCell>{row.articleId}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.asked}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.didNotHelp}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}
