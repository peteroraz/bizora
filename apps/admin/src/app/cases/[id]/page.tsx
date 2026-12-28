"use client";

import { Badge, Button, Checkbox, Select, Skeleton, Textarea } from "@bizora/ui";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useCan } from "@/components/admin-shell";
import { Section } from "@/components/section";
import { AdminApiError, adminApi } from "@/lib/admin-api";
import { CASE_STATUS_LIST, caseTone, type CaseStatus } from "@/lib/cases";
import { when } from "@/lib/format";

type Detail = {
  case: { id: string; reference: string; title: string; status: CaseStatus; source: "report" | "staff"; businessId: string | null; business: string | null; person: { id: string; name: string } | null; owner: { id: string; name: string } | null; createdAt: string; solvedAt: string | null };
  reports: {
    id: string;
    kind: "problem" | "idea";
    message: string;
    page: string | null;
    appVersion: string | null;
    userAgent: string | null;
    online: boolean | null;
    waitingOffline: number | null;
    supportCode: string | null;
    hasScreenshot: boolean;
    sentAt: string;
    person: string;
    email: string | null;
    role: string | null;
    shop: string | null;
  }[];
  notes: { id: string; body: string; toTrader: boolean; at: string; author: string }[];
  assignable: { id: string; name: string }[];
};

/** One support case (ADR-085): what the trader sent, the notes, replies to them, its status and who has it. */
export default function CasePage() {
  const t = useTranslations("cases");
  const errors = useTranslations("errors");
  const { id } = useParams<{ id: string }>();
  const canRead = useCan("cases.read");
  const canAct = useCan("cases.act");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [toTrader, setToTrader] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setDetail(await adminApi<Detail>(`/cases/${id}`));
    } catch (error) {
      setProblem(error instanceof AdminApiError && error.status === 404 ? errors("notFound") : errors("generic"));
    }
  }, [id, errors]);

  useEffect(() => {
    if (canRead) void load();
  }, [canRead, load]);

  async function act(run: () => Promise<Detail>) {
    setBusy(true);
    setProblem(null);
    try {
      setDetail(await run());
      return true;
    } catch (error) {
      setProblem(error instanceof AdminApiError && error.message ? error.message : errors("generic"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!canRead) return <p role="alert">{errors("notAllowed")}</p>;
  if (!detail) return problem ? <p role="alert">{problem}</p> : <Skeleton className="h-64 w-full" />;
  const item = detail.case;
  const reported = detail.reports.length > 0;

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link href="/cases" className="text-sm text-primary underline-offset-2 hover:underline">
          {t("back")}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">
          {item.reference} · {item.title}
        </h1>
        <p className="flex flex-wrap items-center gap-2 text-muted">
          <Badge tone={caseTone[item.status]}>{t(`status.${item.status}`)}</Badge>
          {item.businessId ? (
            <Link href={`/businesses/${item.businessId}`} className="underline-offset-2 hover:underline">
              {item.business}
            </Link>
          ) : item.person ? (
            <Link href={`/people/${item.person.id}`} className="underline-offset-2 hover:underline">
              {t("myBooksPerson", { name: item.person.name })}
            </Link>
          ) : null}
          <span>{t("opened", { when: when(item.createdAt) })}</span>
        </p>
      </div>

      {canAct ? (
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("columns.status")}>
            {CASE_STATUS_LIST.map((status) => (
              <Button
                key={status}
                size="sm"
                variant={item.status === status ? "primary" : "outline"}
                aria-pressed={item.status === status}
                disabled={busy || item.status === status}
                onClick={() => void act(() => adminApi<Detail>(`/cases/${id}`, { method: "PATCH", body: { status } }))}
              >
                {t(`setStatus.${status}`)}
              </Button>
            ))}
          </div>
          <label className="space-y-1 text-sm">
            <span className="block font-medium">{t("columns.owner")}</span>
            <Select
              value={item.owner?.id ?? ""}
              disabled={busy}
              onChange={(event) => void act(() => adminApi<Detail>(`/cases/${id}`, { method: "PATCH", body: { ownerStaffId: event.target.value || null } }))}
            >
              <option value="">{t("nobody")}</option>
              {detail.assignable.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </Select>
          </label>
        </div>
      ) : null}

      {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : null}

      {reported ? (
        <Section title={t("reports")}>
          {detail.reports.map((report) => (
            <div key={report.id} className="space-y-3 rounded-card border border-border p-4" data-testid="case-report">
              <p className="text-sm text-muted">
                {report.role ? t("reportBy", { name: report.person, role: report.role, when: when(report.sentAt) }) : t("reportFromMyBooks", { name: report.person, when: when(report.sentAt) })} · {t(`kinds.${report.kind}`)}
              </p>
              <p className="whitespace-pre-line">{report.message}</p>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <Fact label={t("facts.email")} value={report.email} />
                <Fact label={t("facts.shop")} value={report.shop} />
                <Fact label={t("facts.page")} value={report.page} />
                <Fact label={t("facts.online")} value={report.online === null ? null : report.online ? t("yes") : t("no")} />
                <Fact label={t("facts.waiting")} value={report.waitingOffline === null ? null : String(report.waitingOffline)} />
                <Fact label={t("facts.code")} value={report.supportCode} />
                <Fact label={t("facts.app")} value={report.appVersion} />
                <Fact label={t("facts.device")} value={report.userAgent} />
              </dl>
              {report.hasScreenshot && canAct ? (
                <a
                  href={`/api/admin/v1/cases/${id}/reports/${report.id}/screenshot`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-sm font-medium text-primary underline-offset-2 hover:underline"
                >
                  {t("screenshot")}
                </a>
              ) : null}
            </div>
          ))}
        </Section>
      ) : null}

      <Section title={t("notes")}>
        {detail.notes.length === 0 ? <p className="text-sm text-muted">{t("noNotes")}</p> : null}
        <ol className="space-y-3">
          {detail.notes.map((entry) => (
            <li key={entry.id} className={`rounded-card border p-3 text-sm ${entry.toTrader ? "border-primary" : "border-border"}`}>
              <p className="text-muted">
                {entry.toTrader ? t("repliedBy", { name: entry.author, when: when(entry.at) }) : t("notedBy", { name: entry.author, when: when(entry.at) })}
              </p>
              <p className="whitespace-pre-line">{entry.body}</p>
            </li>
          ))}
        </ol>
        {canAct ? (
          <div className="space-y-2">
            <label htmlFor="case-note" className="block text-sm font-medium">
              {toTrader ? t("replyLabel") : t("noteLabel")}
            </label>
            <Textarea id="case-note" rows={4} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
            <Checkbox
              label={reported ? t("toTrader") : t("toTraderNone")}
              checked={toTrader}
              disabled={!reported}
              onCheckedChange={(checked) => setToTrader(checked === true)}
            />
            <Button
              disabled={busy || note.trim().length < 2}
              onClick={() =>
                void act(() => adminApi<Detail>(`/cases/${id}/notes`, { method: "POST", body: { body: note, toTrader } })).then((done) => {
                  if (done) {
                    setNote("");
                    setToTrader(false);
                  }
                })
              }
            >
              {toTrader ? t("sendReply") : t("addNote")}
            </Button>
          </div>
        ) : null}
      </Section>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="flex gap-2">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
}
