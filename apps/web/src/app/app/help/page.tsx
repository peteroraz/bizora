"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { Badge, Button, Card, EmptyState, FormField, PageHeader, Textarea, useToast } from "@bizora/ui";
import { ExternalLink, ImagePlus, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { formatWhen } from "../../../i18n/format";
import { usePlace } from "../../../lib/access-context";
import { api, lastErrorCode } from "../../../lib/api";
import { screenshotToUpload } from "../../../lib/capture-client";
import { Zora } from "../../../components/zora";

type Report = {
  id: string;
  reference: string;
  kind: "problem" | "idea";
  message: string;
  sentAt: string;
  status: "open" | "waiting" | "solved";
  replies: { body: string; at: string }[];
};

const tone = { open: "warning", waiting: "info", solved: "success" } as const;

/** A path in the app the person came from, or nothing: never a query string or another site. */
function pageFrom(value: string | null) {
  return value && /^\/app(\/[A-Za-z0-9/_\-[\]]*)?$/.test(value) ? value.slice(0, 200) : undefined;
}

/**
 * Help (ADR-085): tell Bukzora support about a problem or an idea, with an optional screenshot. The app adds where
 * the person was, whether the phone is online and how much is waiting to send. Below, their own reports and replies.
 */
function HelpScreen() {
  const t = useTranslations("help");
  const locale = useFormatLocale();
  const place = usePlace();
  const toast = useToast();
  const search = useSearchParams();
  const [kind, setKind] = useState<"problem" | "idea">("problem");
  const [message, setMessage] = useState("");
  const [picture, setPicture] = useState<{ contentType: "image/jpeg"; dataBase64: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reports, setReports] = useState<Report[] | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const reportCard = useRef<HTMLDivElement>(null);
  const from = pageFrom(search.get("from"));
  // The code of an error in the last half hour goes with the report, so support sees what failed (ADR-086).
  const [code] = useState(() => lastErrorCode());

  const load = useCallback(async () => {
    const response = await api("/api/v1/support/reports").catch(() => null);
    setReports(response?.ok ? ((await response.json()).data.items as Report[]) : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    const upload = await screenshotToUpload(chosen).catch(() => null);
    if (!upload) {
      setProblem(t("pictureFailed"));
      return;
    }
    setProblem(null);
    setPicture({ ...upload, name: chosen.name });
  }

  async function send() {
    setBusy(true);
    setProblem(null);
    try {
      const waiting = await import("../../../lib/offline/outbox").then((outbox) => outbox.summary()).catch(() => null);
      const response = await api("/api/v1/support/reports", {
        method: "POST",
        body: JSON.stringify({
          kind,
          message,
          page: from,
          online: navigator.onLine,
          waitingOffline: waiting?.devicePending,
          supportCode: code ?? undefined,
          screenshot: picture ? { contentType: picture.contentType, dataBase64: picture.dataBase64 } : undefined,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setProblem(payload?.error?.message ?? t("failed"));
        return;
      }
      setMessage("");
      setPicture(null);
      toast.push(t("sent"), "success");
      await load();
    } catch {
      setProblem(t("offline"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title={t("title")} description={t("lead")} />
      {/* ADR-099: every guide, and the whole user manual, on Bukzora's website. */}
      <a href="/guide" target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 rounded-card border border-border p-4 hover:bg-secondary" data-testid="help-guides">
        <span>
          <span className="block font-semibold">{t("guidesTitle")}</span>
          <span className="block text-sm text-muted">{t("guidesLead")}</span>
        </span>
        <ExternalLink className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      </a>
      <Zora
        from={from}
        onAskSupport={(question) => {
          // Zora had no answer: carry the question into a report, for the person to finish and send.
          setKind("problem");
          setMessage(t("fromZora", { question }));
          reportCard.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          window.setTimeout(() => document.getElementById("help-message")?.focus(), 300);
        }}
      />
      <div ref={reportCard} className="scroll-mt-4">
      <Card className="space-y-4">
        <h2 className="font-semibold">{t("reportTitle")}</h2>
        <div role="radiogroup" aria-label={t("kindLabel")} className="flex gap-2">
          {(["problem", "idea"] as const).map((choice) => (
            <Button key={choice} type="button" size="sm" role="radio" aria-checked={kind === choice} variant={kind === choice ? "primary" : "outline"} onClick={() => setKind(choice)}>
              {t(`kind.${choice}`)}
            </Button>
          ))}
        </div>
        <FormField id="help-message" label={t(`messageLabel.${kind}`)} hint={t(`messageHint.${kind}`)}>
          <Textarea id="help-message" aria-describedby="help-message-hint" value={message} maxLength={1000} rows={5} onChange={(event) => setMessage(event.target.value)} data-testid="help-message" />
        </FormField>
        <div className="flex flex-wrap items-center gap-3">
          <input ref={file} type="file" accept="image/*" className="sr-only" aria-label={t("addPicture")} onChange={(event) => void choose(event.target.files?.[0])} />
          {picture ? (
            <span className="inline-flex items-center gap-2 rounded-pill border border-border px-3 py-1 text-sm">
              {t("pictureAdded")}
              <button type="button" aria-label={t("removePicture")} onClick={() => setPicture(null)}>
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </span>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => file.current?.click()}>
              <ImagePlus className="h-4 w-4" aria-hidden="true" /> {t("addPicture")}
            </Button>
          )}
        </div>
        <p className="text-sm text-muted">{t("whatWeSee")}</p>
        {code ? <p className="text-sm text-muted">{t("withCode", { code })}</p> : null}
        {problem ? (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        ) : null}
        <Button type="button" disabled={busy || message.trim().length < 5} onClick={() => void send()}>
          {t("send")}
        </Button>
      </Card>
      </div>

      <section className="space-y-3" aria-labelledby="help-mine">
        <h2 id="help-mine" className="text-lg font-semibold">
          {t("mine")}
        </h2>
        {reports === null ? null : reports.length === 0 ? (
          <EmptyState title={t("noneTitle")} description={t("noneLead")} />
        ) : (
          reports.map((report) => (
            <Card key={report.id} className="space-y-2" data-testid="help-report">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-muted">
                  {report.reference} · {formatWhen(report.sentAt, locale, place.timezone)}
                </span>
                <Badge tone={tone[report.status]}>{t(`status.${report.status}`)}</Badge>
              </div>
              <p className="whitespace-pre-line">{report.message}</p>
              {report.replies.map((reply) => (
                <div key={reply.at} className="rounded-card border border-border bg-secondary p-3 text-sm">
                  <p className="font-medium">{t("reply", { when: formatWhen(reply.at, locale, place.timezone) })}</p>
                  <p className="whitespace-pre-line">{reply.body}</p>
                </div>
              ))}
            </Card>
          ))
        )}
      </section>
    </div>
  );
}

export default function HelpPage() {
  return (
    <Suspense>
      <HelpScreen />
    </Suspense>
  );
}
