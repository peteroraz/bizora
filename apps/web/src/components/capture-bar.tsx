"use client";

import type { AiCredits, CaptureResult, CaptureTarget } from "@bizora/contracts";
import { CAPTURE_MAX_AUDIO_SECONDS, CAPTURE_MAX_FILES } from "@bizora/contracts";
import { Button } from "@bizora/ui";
import { Camera, Mic, Square } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatDay } from "../i18n/format";
import { api } from "../lib/api";
import { fileToCapture, recorderOptions, recordingType, VOICE_INPUT } from "../lib/capture-client";
import { readCapture } from "../lib/capture-read";

type Status = { enabled: boolean; credits: AiCredits; targets: CaptureTarget[] };

/**
 * Photo, scan and voice note capture (ADR-018). The AI's rows are added to the review table as drafts; nothing is
 * saved until the person checks the rows and presses Save. With `streamRows`, `onRows` is called each time more rows
 * are read, then once more with the rest and the warnings, so a long list starts to show at once (ADR-119);
 * without it, once with the whole result.
 */
export function CaptureBar({ target, onRows, compact = false, streamRows = false }: { target: CaptureTarget; onRows: (result: CaptureResult) => void; compact?: boolean; streamRows?: boolean }) {
  const t = useTranslations("capture");
  const locale = useFormatLocale();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [note, setNote] = useState("");
  const [readSoFar, setReadSoFar] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<number | null>(null);

  /** Reads left are counted on the server; a failed read can still have used one, so ask again after a failure. */
  function refresh() {
    void api("/api/v1/captures/status")
      .then(async (response) => (response.ok ? setStatus((await response.json()).data) : undefined))
      .catch(() => undefined);
  }

  useEffect(() => {
    refresh();
    return () => {
      if (timer.current) window.clearInterval(timer.current);
      recorder.current?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  if (!status?.enabled || !status.targets.includes(target)) return null;
  // ADR-120: no AI credits left this month, so photos and voice notes cannot be read until the 1st and the buttons stop.
  const used = status.credits.state === "out";

  async function send(input: { files: { mimeType: string; data: string }[] } | { recording: Blob }) {
    setError(null);
    setBusy(true);
    setReadSoFar(0);
    let shown = 0;
    const early = streamRows
      ? (rows: Record<string, string>[]) => {
          shown += rows.length;
          setReadSoFar(shown);
          onRows({ target, rows, warnings: [], transcript: null, credits: status!.credits });
        }
      : undefined;
    try {
      const outcome = await readCapture({ target, ...(note.trim() ? { note: note.trim() } : {}), ...input }, early);
      if ("error" in outcome) {
        setError(outcome.error.message ?? t("failed"));
        if (outcome.error.code === "AI_CREDITS_USED") setStatus((current) => (current ? { ...current, credits: { ...current.credits, left: 0, state: "out" } } : current));
        else refresh();
        return;
      }
      const result = outcome.result;
      setStatus((current) => (current ? { ...current, credits: result.credits } : current));
      if (result.rows.length === 0) setError(t("nothingRead"));
      // Rows already shown are not added twice.
      onRows(streamRows ? { ...result, rows: result.rows.slice(shown) } : result);
    } catch {
      setError(t("offline"));
    } finally {
      setBusy(false);
      setReadSoFar(0);
    }
  }

  async function pickFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    if (list.length > CAPTURE_MAX_FILES) {
      setError(t("tooManyFiles", { max: CAPTURE_MAX_FILES }));
      return;
    }
    setBusy(true);
    const files = await Promise.all(Array.from(list).map((file) => fileToCapture(file)));
    await send({ files });
  }

  async function startRecording() {
    setError(null);
    const type = recordingType();
    if (type === null || !navigator.mediaDevices?.getUserMedia) {
      setError(t("noRecording"));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia(VOICE_INPUT);
      const media = new MediaRecorder(stream, recorderOptions(type));
      const chunks: Blob[] = [];
      media.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      media.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (timer.current) window.clearInterval(timer.current);
        setRecording(false);
        const blob = new Blob(chunks, { type: media.mimeType || type || "audio/webm" });
        if (blob.size > 0) void send({ recording: blob });
      };
      recorder.current = media;
      media.start(1000);
      setSeconds(0);
      setRecording(true);
      timer.current = window.setInterval(() => {
        setSeconds((value) => {
          if (value + 1 >= CAPTURE_MAX_AUDIO_SECONDS) recorder.current?.stop();
          return value + 1;
        });
      }, 1000);
    } catch {
      setError(t("micDenied"));
    }
  }

  return (
    <div className="space-y-2 rounded-card border border-dashed border-primary/50 bg-primary/5 p-4">
      <p className="text-sm font-medium">{t(`title.${target}`)}</p>
      {compact ? null : <p className="text-sm text-muted">{t("lead")}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <label className={`inline-flex cursor-pointer items-center gap-2 rounded-control bg-primary px-4 py-2 text-sm font-medium text-primary-fg ${busy || recording || used ? "pointer-events-none opacity-60" : ""}`} aria-disabled={busy || recording || used}>
          <Camera className="h-4 w-4" aria-hidden="true" />
          {t("photo")}
          <input
            type="file"
            accept="image/*,application/pdf,audio/*"
            multiple
            className="sr-only"
            aria-label={t("photo")}
            disabled={busy || recording || used}
            onChange={(event) => {
              void pickFiles(event.target.files);
              event.target.value = "";
            }}
          />
        </label>
        {recording ? (
          <Button type="button" variant="secondary" onClick={() => recorder.current?.stop()}>
            <Square className="mr-2 h-4 w-4" aria-hidden="true" />
            {t("stop", { seconds })}
          </Button>
        ) : (
          <Button type="button" variant="secondary" disabled={busy || used} onClick={() => void startRecording()} data-testid="capture-voice">
            <Mic className="mr-2 h-4 w-4" aria-hidden="true" />
            {t("voice")}
          </Button>
        )}
        <span className={`text-xs ${status.credits.state === "ok" ? "text-muted" : "text-warning"}`} data-testid="capture-remaining">
          {used ? t("noneLeft", { date: formatDay(status.credits.resetsOn, locale) }) : t(status.credits.state === "low" ? "creditsLow" : "credits", { count: status.credits.left })}
        </span>
      </div>
      {compact ? null : (
        <label className="block text-sm">
          <span className="text-muted">{t("noteLabel")}</span>
          <input className="mt-1 w-full rounded-control border border-border bg-background px-2 py-1" value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />
        </label>
      )}
      {busy ? (
        <p className="text-sm" role="status">
          {readSoFar > 0 ? t("readingSoFar", { count: readSoFar }) : t("reading")}
        </p>
      ) : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
