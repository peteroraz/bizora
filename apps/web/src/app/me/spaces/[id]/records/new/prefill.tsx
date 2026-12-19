"use client";

import { amountText, type ReceiptReading, type VoiceRecordReading } from "@bizora/contracts";
import { Button, Card, Input } from "@bizora/ui";
import { Mic, Square, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { api } from "../../../../../../lib/api";
import { blobToCapture, recordingType } from "../../../../../../lib/capture-client";
import { SHARE_CACHE, SHARED_RECEIPT } from "../../../../../../lib/offline/share";
import type { Book } from "../../book-setup";
import { type EntryKind, nowLocal } from "../shared";

export type Mode = "in" | "out" | "lend" | "borrow" | "repay";
export type CheckField = "kind" | "amount" | "when" | "person" | "category" | "note" | "reference";
/** What a receipt or a spoken record filled in, for the person to check before saving (ADR-116). */
export type Prefill = {
  mode: Mode;
  values: { amount?: string; when?: string; person?: string; categoryId?: string; note?: string; reference?: string };
  check: CheckField[];
  evidenceIds: string[];
  readingId: string | null;
  source: "receipt" | "voice";
  notices: string[];
};

const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;
const VOICE_MAX_SECONDS = 60;

const errorOf = async (response: Response | null) => ((await response?.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null)?.error ?? null;

/** A day and maybe a time from a reading, as a datetime-local value; now when the day wasn't read. */
function whenFrom(day: string | null, time: string | null) {
  if (!day) return nowLocal();
  return `${day}T${time ?? nowLocal().slice(11, 16)}`;
}

/** Upload a receipt (photo, screenshot or PDF), keep it unchanged, and read it if the day's reads allow. */
export function ReceiptStep({ book, onReady }: { book: Book; onReady: (prefill: Prefill) => void }) {
  const t = useTranslations("me.prefill");
  const [busy, setBusy] = useState<"upload" | "read" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  async function use(file: Blob, name: string) {
    setError(null);
    if (file.size > RECEIPT_MAX_BYTES) {
      setError(t("tooBig"));
      return;
    }
    setBusy("upload");
    const uploaded = await api(
      `/api/v1/spaces/${book.id}/evidence`,
      { method: "POST", body: file, headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(name.slice(0, 200)) } },
      { waitMs: 60_000 },
    ).catch(() => null);
    if (!uploaded) {
      setBusy(null);
      setError(t("needsNetwork"));
      return;
    }
    if (!uploaded.ok) {
      setBusy(null);
      setError((await errorOf(uploaded))?.message ?? t("uploadFailed"));
      return;
    }
    const { evidence, usedOn } = (await uploaded.json()).data as { evidence: { id: string }; usedOn: number };
    const notices = usedOn > 0 ? [t("alreadyUsed")] : [];
    setBusy("read");
    const read = await api(`/api/v1/spaces/${book.id}/evidence/${evidence.id}/read`, { method: "POST" }, { waitMs: 45_000 }).catch(() => null);
    setBusy(null);
    if (!read?.ok) {
      // The receipt stays attached; the person types the details (the day's reads may be used up, or reading is off).
      notices.push((await errorOf(read))?.message ?? t("readFailed"));
      onReady({ mode: "out", values: {}, check: [], evidenceIds: [evidence.id], readingId: null, source: "receipt", notices });
      return;
    }
    const reading = (await read.json()).data.reading as { id: string; fields: ReceiptReading };
    onReady({ ...fromReceipt(reading.fields, book.currency), evidenceIds: [evidence.id], readingId: reading.id, notices: [...notices, ...receiptNotices(reading.fields, book.currency, t)] });
  }

  // A receipt shared from another app is used straight away.
  useEffect(() => {
    if (started.current || typeof caches === "undefined" || !new URLSearchParams(window.location.search).has("shared")) return;
    started.current = true;
    void (async () => {
      const cache = await caches.open(SHARE_CACHE);
      const shared = await cache.match(SHARED_RECEIPT);
      if (!shared) return;
      await cache.delete(SHARED_RECEIPT);
      await use(await shared.blob(), decodeURIComponent(shared.headers.get("x-file-name") ?? "receipt"));
    })();
    // `use` reads only stable values.
  }, []);

  return (
    <Card className="space-y-3">
      <p className="text-sm">{t("receiptLead")}</p>
      <label className={`inline-flex cursor-pointer items-center gap-2 rounded-control bg-primary px-4 py-2.5 text-sm font-medium text-primary-fg ${busy ? "pointer-events-none opacity-60" : ""}`}>
        <Upload className="h-4 w-4" aria-hidden="true" />
        {busy === "upload" ? t("uploading") : busy === "read" ? t("reading") : t("pick")}
        <Input
          type="file"
          accept="image/*,application/pdf"
          className="sr-only"
          aria-label={t("pick")}
          disabled={Boolean(busy)}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void use(file, file.name);
          }}
        />
      </label>
      <p className="text-xs text-muted">{t("iphoneHelp")}</p>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}

function fromReceipt(fields: ReceiptReading, currency: string): Omit<Prefill, "evidenceIds" | "readingId" | "notices"> {
  const check: CheckField[] = [];
  const out = fields.direction.value !== "in";
  if (fields.direction.confidence !== "sure") check.push("kind");
  const amount = fields.amount.value && (!fields.currency.value || fields.currency.value === currency) ? amountText(BigInt(fields.amount.value), currency) : undefined;
  if (fields.amount.confidence !== "sure" || !amount) check.push("amount");
  // A time later than now can't be right (and can't be saved): it becomes now, to check.
  const read = whenFrom(fields.date.value, fields.time.value);
  const when = read > nowLocal() ? nowLocal() : read;
  if (fields.date.confidence !== "sure" || fields.time.confidence === "check" || when !== read) check.push("when");
  const person = out ? fields.recipientName : fields.senderName;
  if (person.confidence === "check") check.push("person");
  if (fields.reference.confidence === "check") check.push("reference");
  if (fields.narration.confidence === "check") check.push("note");
  return {
    mode: out ? "out" : "in",
    values: { amount, when, person: person.value ?? undefined, note: fields.narration.value ?? undefined, reference: fields.reference.value ?? undefined },
    check,
    source: "receipt",
  };
}

function receiptNotices(fields: ReceiptReading, currency: string, t: ReturnType<typeof useTranslations>) {
  const notices: string[] = [];
  if (fields.status.value === "pending") notices.push(t("pending"));
  if (fields.status.value === "failed") notices.push(t("failed"));
  if (fields.currency.value && fields.currency.value !== currency) notices.push(t("otherCurrency", { currency: fields.currency.value, book: currency }));
  return notices;
}

/** Speak a record: up to a minute of sound, read once and never kept (ADR-018, ADR-116). */
export function VoiceStep({ book, onReady }: { book: Book; onReady: (prefill: Prefill) => void }) {
  const t = useTranslations("me.prefill");
  const [state, setState] = useState<"idle" | "recording" | "reading">("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current) window.clearInterval(timer.current);
      if (recorder.current?.state === "recording") recorder.current.stop();
    },
    [],
  );

  async function send(blob: Blob) {
    setState("reading");
    const audio = await blobToCapture(blob);
    const response = await api(`/api/v1/books/${book.id}/voice`, { method: "POST", body: JSON.stringify(audio) }, { waitMs: 45_000 }).catch(() => null);
    if (!response?.ok) {
      setState("idle");
      setError(response ? ((await errorOf(response))?.message ?? t("readFailed")) : t("needsNetwork"));
      return;
    }
    const reading = (await response.json()).data.reading as { id: string; fields: VoiceRecordReading };
    onReady(fromVoice(reading.id, reading.fields, book.currency));
  }

  async function start() {
    setError(null);
    const type = recordingType();
    if (type === null || !navigator.mediaDevices?.getUserMedia) {
      setError(t("noRecording"));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const media = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      media.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      media.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (timer.current) window.clearInterval(timer.current);
        const blob = new Blob(chunks, { type: media.mimeType || type || "audio/webm" });
        if (blob.size > 0) void send(blob);
        else setState("idle");
      };
      recorder.current = media;
      media.start(1000);
      setSeconds(0);
      setState("recording");
      timer.current = window.setInterval(() => {
        setSeconds((value) => {
          if (value + 1 >= VOICE_MAX_SECONDS) recorder.current?.stop();
          return value + 1;
        });
      }, 1000);
    } catch {
      setError(t("micDenied"));
    }
  }

  return (
    <Card className="space-y-3">
      <p className="text-sm">{t("voiceLead")}</p>
      <p className="text-sm text-muted">{t("voiceExample")}</p>
      {state === "recording" ? (
        <Button variant="danger" onClick={() => recorder.current?.stop()}>
          <Square className="h-4 w-4" aria-hidden="true" /> {t("stop", { seconds })}
        </Button>
      ) : (
        <Button onClick={() => void start()} disabled={state === "reading"}>
          <Mic className="h-4 w-4" aria-hidden="true" /> {state === "reading" ? t("listening") : t("speak")}
        </Button>
      )}
      <p className="text-xs text-muted">{t("notKept")}</p>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}

function fromVoice(readingId: string, fields: VoiceRecordReading, currency: string): Prefill {
  const kind = (fields.kind.value ?? "out") as EntryKind;
  const mode: Mode = kind === "repay_in" || kind === "repay_out" ? "repay" : kind;
  const check: CheckField[] = [];
  const unsure = (field: keyof VoiceRecordReading) => fields[field].confidence !== "sure";
  if (unsure("kind")) check.push("kind");
  if (unsure("amount")) check.push("amount");
  if (fields.date.confidence === "check") check.push("when");
  if (fields.personName.confidence === "check") check.push("person");
  if (fields.category.confidence === "check") check.push("category");
  if (fields.note.confidence === "check") check.push("note");
  return {
    mode,
    values: {
      amount: fields.amount.value ? amountText(BigInt(fields.amount.value), currency) : undefined,
      when: whenFrom(fields.date.value, null),
      person: fields.personName.value ?? undefined,
      categoryId: fields.category.value ?? undefined,
      note: fields.note.value ?? undefined,
    },
    check,
    evidenceIds: [],
    readingId,
    source: "voice",
    notices: [],
  };
}
