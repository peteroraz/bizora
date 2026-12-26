"use client";

import { PILOT_FEEDBACK_COMMENT_MAX, type PilotFeedbackAnswer } from "@bizora/contracts";
import { Button, Card, Textarea } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";

const CHOICES = ["very", "somewhat", "not_yet"] as const satisfies readonly PilotFeedbackAnswer[];

/**
 * The pilot's one question, after 2 weeks and after 4 weeks of My Books (ADR-129, plan 6.2). Shown only when it is
 * due; Not now counts as an answer, so it never comes back for that week. Bukzora's team reads every answer.
 */
export function PilotQuestion() {
  const t = useTranslations("me.pilotQuestion");
  const [week, setWeek] = useState<2 | 4 | null>(null);
  const [choice, setChoice] = useState<PilotFeedbackAnswer | null>(null);
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"asking" | "sending" | "thanks">("asking");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api("/api/v1/me/pilot-feedback", {}, { background: true })
      .then(async (response) => (response.ok ? setWeek((await response.json()).data.due?.week ?? null) : undefined))
      .catch(() => undefined);
  }, []);

  async function send(answer: PilotFeedbackAnswer) {
    if (!week) return;
    setState("sending");
    setError(null);
    const response = await api("/api/v1/me/pilot-feedback", { method: "POST", body: JSON.stringify({ week, answer, comment: answer === "skipped" ? null : comment.trim() || null }) }).catch(() => null);
    if (!response?.ok) {
      setState("asking");
      setError(response ? t("failed") : t("needsNetwork"));
      return;
    }
    if (answer === "skipped") setWeek(null);
    else setState("thanks");
  }

  if (!week) return null;
  if (state === "thanks") {
    return (
      <Card className="space-y-1" role="status" data-testid="pilot-question">
        <p className="font-medium">{t("thanks")}</p>
        <p className="text-sm text-muted">{t("thanksBody")}</p>
      </Card>
    );
  }
  return (
    <Card className="space-y-3" data-testid="pilot-question">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <p className="text-sm text-muted">{t("lead", { weeks: week })}</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t("title")}>
        {CHOICES.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={choice === value}
            onClick={() => setChoice(value)}
            className={`min-h-11 rounded-control border px-3 text-sm font-medium ${choice === value ? "border-primary bg-primary text-primary-fg" : "border-border bg-card hover:bg-secondary"}`}
          >
            {t(`choices.${value}`)}
          </button>
        ))}
      </div>
      <div className="space-y-1">
        <label htmlFor="pilot-comment" className="text-sm font-medium">
          {t("comment")}
        </label>
        <Textarea id="pilot-comment" rows={2} maxLength={PILOT_FEEDBACK_COMMENT_MAX} value={comment} onChange={(event) => setComment(event.target.value)} />
      </div>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => choice && void send(choice)} disabled={!choice || state === "sending"}>
          {t("send")}
        </Button>
        <Button variant="ghost" onClick={() => void send("skipped")} disabled={state === "sending"}>
          {t("notNow")}
        </Button>
      </div>
    </Card>
  );
}
