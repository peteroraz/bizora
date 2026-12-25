"use client";

import type { MyBooksMeasures } from "@bizora/contracts";
import { Badge, Select, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useCan } from "@/components/admin-shell";
import { adminApi } from "@/lib/admin-api";
import { usd } from "@/lib/costs";
import { when } from "@/lib/format";
import { MeasuresTabs } from "../tabs";

const PERIODS = [7, 14, 30, 90];

/** A share as a whole percent, or a dash when there is nothing to divide by. */
const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part * 100) / whole)}%` : "–");
/** "2026-12" → "December 2026". */
const monthName = (month: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));

/** My Books pilot measures (ADR-124): use, AI reading accuracy, confirmation answers and AI cost. Counts only. */
export default function MyBooksMeasuresPage() {
  const t = useTranslations("measures.myBooks");
  const shared = useTranslations("measures");
  const errors = useTranslations("errors");
  const allowed = useCan("people.read");
  const [days, setDays] = useState(14);
  const [data, setData] = useState<MyBooksMeasures | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!allowed) return;
    setData(null);
    setFailed(false);
    adminApi<MyBooksMeasures>(`/pilot/measures/my-books?days=${days}`)
      .then(setData)
      .catch(() => setFailed(true));
  }, [allowed, days]);

  if (!allowed) return <p role="alert">{errors("notAllowed")}</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{shared("title")}</h1>
          <p className="text-muted">{t("lead")}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          {shared("period")}
          <Select value={String(days)} onChange={(event) => setDays(Number(event.target.value))} data-testid="book-measures-days">
            {PERIODS.map((period) => (
              <option key={period} value={period}>
                {shared("days", { count: period })}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <MeasuresTabs />
      {failed ? (
        <p role="alert" className="text-sm text-danger">
          {t("failed")}
        </p>
      ) : !data ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <Measures data={data} />
      )}
    </div>
  );
}

/** The answers to the week-2 and week-4 question (ADR-129), in the order shown. */
const FEEDBACK_ANSWERS = ["very", "somewhat", "not_yet", "skipped"] as const;

function Measures({ data }: { data: MyBooksMeasures }) {
  const t = useTranslations("measures.myBooks");
  const shared = useTranslations("measures");
  const { totals } = data;

  // Each target from the pilot plan, with whether it is met so far. Nothing to measure yet is neither.
  const targets = [
    { key: "steady", label: t("targets.steady"), value: percent(totals.steady.people, totals.steady.of), detail: t("targets.steadyDetail", totals.steady), met: totals.steady.of ? totals.steady.people * 2 >= totals.steady.of : null },
    {
      key: "receipts",
      label: t("targets.receipts"),
      value: percent(totals.receipts.noneWrong, totals.receipts.saved),
      detail: t("targets.receiptsDetail", { right: totals.receipts.noneWrong, saved: totals.receipts.saved }),
      met: totals.receipts.saved ? totals.receipts.noneWrong * 100 >= totals.receipts.saved * 95 : null,
    },
    {
      key: "links",
      label: t("targets.links"),
      value: percent(totals.links.answeredIn3Days, totals.links.due),
      detail: t("targets.linksDetail", { answered: totals.links.answeredIn3Days, due: totals.links.due }),
      met: totals.links.due ? totals.links.answeredIn3Days * 100 >= totals.links.due * 40 : null,
    },
    { key: "cost", label: t("targets.cost", { month: monthName(data.month) }), value: usd(totals.ai.perActivePersonMicros), detail: t("targets.costDetail", { total: usd(totals.ai.usedMicros), people: totals.ai.activePeople }), met: null },
  ];

  const tiles = [
    { label: t("tiles.people"), value: t("tiles.peopleValue", { withBook: totals.withBook, people: totals.people }) },
    { label: t("tiles.active"), value: String(totals.activeInPeriod) },
    { label: t("tiles.records"), value: String(totals.records.added) },
    { label: t("tiles.corrected"), value: t("tiles.correctedValue", totals.records) },
    { label: t("tiles.receipts"), value: t("tiles.readsValue", { reads: totals.receipts.reads, saved: totals.receipts.saved }) },
    { label: t("tiles.voice"), value: t("tiles.readsValue", { reads: totals.voice.reads, saved: totals.voice.saved }) },
    { label: t("tiles.links"), value: t("tiles.linksValue", totals.links) },
  ];

  return (
    <>
      <section className="space-y-2" aria-labelledby="book-targets">
        <h2 id="book-targets" className="text-lg font-semibold">
          {t("targets.title")}
        </h2>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="book-measures-targets">
          {targets.map((target) => (
            <div key={target.key} className="rounded-card border border-border p-3" data-testid={`book-target-${target.key}`}>
              <dt className="text-sm text-muted">{target.label}</dt>
              <dd className="flex items-center gap-2 text-xl font-semibold tabular-nums">
                {target.value}
                {target.met === null ? null : <Badge tone={target.met ? "success" : "warning"}>{target.met ? t("targets.met") : t("targets.notYet")}</Badge>}
              </dd>
              <dd className="text-xs text-muted">{target.detail}</dd>
            </div>
          ))}
        </dl>
      </section>

      <dl className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4" data-testid="book-measures-totals">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-card border border-border p-3">
            <dt className="text-sm text-muted">{tile.label}</dt>
            <dd className="text-xl font-semibold tabular-nums">{tile.value}</dd>
          </div>
        ))}
      </dl>

      <section className="space-y-2" aria-labelledby="book-accuracy">
        <h2 id="book-accuracy" className="text-lg font-semibold">
          {t("accuracy.title")}
        </h2>
        <p className="text-sm text-muted">{t("accuracy.lead")}</p>
        <Table data-testid="book-measures-accuracy">
          <TableHeader>
            <TableRow>
              <TableHead>{t("accuracy.reading")}</TableHead>
              <TableHead className="text-right">{t("accuracy.saved")}</TableHead>
              <TableHead className="text-right">{t("accuracy.noneWrong")}</TableHead>
              <TableHead className="text-right">{t("accuracy.wrongFields")}</TableHead>
              <TableHead className="text-right">{t("accuracy.checkedRight")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(["receipts", "voice"] as const).map((key) => {
              const row = totals[key];
              return (
                <TableRow key={key}>
                  <TableCell>{t(`accuracy.${key}`)}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.saved}</TableCell>
                  <TableCell className="text-right tabular-nums">{percent(row.noneWrong, row.saved)}</TableCell>
                  <TableCell className="text-right tabular-nums">{t("accuracy.ofFields", { count: row.wrong, fields: row.fields })}</TableCell>
                  <TableCell className="text-right tabular-nums">{t("accuracy.ofChecked", { right: row.checkedRight, checked: row.checked })}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </section>

      <section className="space-y-2" aria-labelledby="book-calls" data-testid="book-measures-calls">
        <h2 id="book-calls" className="text-lg font-semibold">
          {shared("calls.title")}
        </h2>
        <p className="text-sm text-muted">{t("calls.lead")}</p>
        {data.calls.length === 0 ? (
          <p className="text-sm">{shared("calls.none")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.person")}</TableHead>
                <TableHead>{shared("calls.why")}</TableHead>
                <TableHead>{t("columns.lastRecord")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.calls.map((call) => (
                <TableRow key={call.id} data-testid={`book-call-${call.id}`}>
                  <TableCell>
                    <Link href={`/people/${call.id}`} className="font-medium underline-offset-2 hover:underline">
                      {call.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-sm">{t(`calls.reason.${call.reason}`, { days: call.days })}</TableCell>
                  <TableCell className="text-sm">{call.lastRecordAt ? when(call.lastRecordAt) : shared("never")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="book-feedback" data-testid="book-measures-feedback">
        <h2 id="book-feedback" className="text-lg font-semibold">
          {t("feedback.title")}
        </h2>
        <p className="text-sm text-muted">{t("feedback.lead")}</p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("feedback.week")}</TableHead>
              {FEEDBACK_ANSWERS.map((answer) => (
                <TableHead key={answer} className="text-right">
                  {t(`feedback.answers.${answer}`)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {([2, 4] as const).map((week) => (
              <TableRow key={week}>
                <TableCell>{t("feedback.weekN", { week })}</TableCell>
                {FEEDBACK_ANSWERS.map((answer) => (
                  <TableCell key={answer} className="text-right tabular-nums">
                    {data.feedback[week === 2 ? "week2" : "week4"][answer]}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {data.feedback.comments.length === 0 ? (
          <p className="text-sm">{t("feedback.noComments")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-card border border-border">
            {data.feedback.comments.map((item) => (
              <li key={item.id} className="space-y-1 p-3">
                <p className="whitespace-pre-line text-sm">{item.comment}</p>
                <p className="text-xs text-muted">
                  <Link href={`/people/${item.userId}`} className="underline-offset-2 hover:underline">
                    {item.name}
                  </Link>
                  {" · "}
                  {t("feedback.weekN", { week: item.week })} · {t(`feedback.answers.${item.answer}`)} · {when(item.at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="book-people">
        <h2 id="book-people" className="text-lg font-semibold">
          {t("people.title")}
        </h2>
        <p className="text-sm text-muted">{t("people.lead", { month: monthName(data.month) })}</p>
        {data.people.length === 0 ? (
          <p className="text-sm">{t("people.none")}</p>
        ) : (
          <Table data-testid="book-measures-people">
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.person")}</TableHead>
                <TableHead className="text-right">{t("columns.books")}</TableHead>
                <TableHead className="text-right">{t("columns.records")}</TableHead>
                <TableHead className="text-right">{t("columns.weeks")}</TableHead>
                <TableHead>{t("columns.lastRecord")}</TableHead>
                <TableHead className="text-right">{t("columns.reads")}</TableHead>
                <TableHead className="text-right">{t("columns.links")}</TableHead>
                <TableHead className="text-right">{t("columns.ai")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.people.map((person) => (
                <TableRow key={person.id} data-testid={`book-person-${person.id}`}>
                  <TableCell>
                    <Link href={`/people/${person.id}`} className="font-medium underline-offset-2 hover:underline">
                      {person.name}
                    </Link>{" "}
                    {person.switchedOn ? null : <Badge tone="info">{t("people.switchedOff")}</Badge>}
                    {person.email ? <span className="block text-xs text-muted">{person.email}</span> : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{person.books}</TableCell>
                  <TableCell className="text-right tabular-nums">{person.records}</TableCell>
                  <TableCell className="text-right tabular-nums">{t("people.weeksValue", { weeks: person.weeksActive })}</TableCell>
                  <TableCell className="text-sm">{person.lastRecordAt ? when(person.lastRecordAt) : shared("never")}</TableCell>
                  <TableCell className="text-right tabular-nums">{t("people.readsValue", { receipts: person.receiptReads, voice: person.voiceReads })}</TableCell>
                  <TableCell className="text-right tabular-nums">{t("people.linksValue", { answered: person.linksAnswered, made: person.linksMade })}</TableCell>
                  <TableCell className="text-right tabular-nums">{usd(person.aiMicros)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
      <p className="text-xs text-muted">{t("note")}</p>
    </>
  );
}
