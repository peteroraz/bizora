"use client";

import { amountText, readsAsRecords, type ReceiptReading, type VoiceRecordReading } from "@bizora/contracts";
import { Button, Card } from "@bizora/ui";
import { Camera, Mic, Square, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { api } from "../../../../../../lib/api";
import { blobToCapture, recorderOptions, recordingType, VOICE_INPUT } from "../../../../../../lib/capture-client";
import { keepReceipt, type KeptReceipt } from "../../../../../../lib/offline/books-receipts";
import { SHARE_CACHE, SHARED_RECEIPT } from "../../../../../../lib/offline/share";
import { useMe } from "../../../../me-context";
import { looksLikeRecordsFile, PROOF_ACCEPT, PROOF_MAX_BYTES, uploadProof } from "../../../../proof";
import type { Book } from "../../book-setup";
import type { EntryKind } from "../shared";
import { whenFrom } from "./when";

export type Mode = "in" | "out" | "lend" | "borrow" | "repay";
export type CheckField = "kind" | "amount" | "when" | "person" | "category" | "note" | "reference";
/** What a receipt or a spoken record filled in, for the person to check before saving (ADR-116). */
export type Prefill = {
  mode: Mode;
  values: { amount?: string; when?: string; person?: string; categoryId?: string; note?: string; reference?: string };
  check: CheckField[];
  evidenceIds: string[];
  readingId: string | null;
  source: "receipt" | "voice" | "file";
  notices: string[];
};

/** A voice note or a document read into several records to check (ADR-140); each saved record keeps the file. */
export type FileFound = { evidenceId: string; name: string; contentType: string; records: { id: string; fields: VoiceRecordReading }[]; more: boolean; notices: string[] };

const VOICE_MAX_SECONDS = 60;

const errorOf = async (response: Response | null) => ((await response?.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null)?.error ?? null;

/**
 * Upload a receipt (photo, screenshot or PDF), keep it unchanged, and read it if the day's reads allow. With no
 * network, the file is kept on this phone and read when the network is back (ADR-128); the book's page shows it.
 * A voice note, Word, Excel or CSV file is read into every record it lists instead (ADR-140); that needs the network.
 */
export function ReceiptStep({ book, onReady, onMany }: { book: Book; onReady: (prefill: Prefill) => void; onMany: (found: FileFound) => void }) {
  const t = useTranslations("me.prefill");
  const kept = useTranslations("me.keptReceipts");
  const me = useMe();
  const router = useRouter();
  const [busy, setBusy] = useState<"upload" | "read" | "readFile" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  async function keepOnPhone(file: Blob, name: string) {
    const saved = await keepReceipt({ id: crypto.randomUUID(), userId: me.user.id, spaceId: book.id, bookName: book.name, currency: book.currency, name, file }).catch(() => null);
    setBusy(null);
    if (!saved) {
      setError(kept("couldntKeep"));
      return;
    }
    router.push(`/me/spaces/${book.id}`);
  }

  async function use(file: Blob, name: string) {
    setError(null);
    if (file.size > PROOF_MAX_BYTES) {
      setError(t("tooBig"));
      return;
    }
    setBusy("upload");
    const uploaded = typeof navigator !== "undefined" && navigator.onLine === false ? ({ error: "network" } as const) : await uploadProof(book.id, file, name);
    if ("error" in uploaded && uploaded.error === "network") {
      // Only photos and PDFs wait on the phone; voice notes and documents are read online (ADR-140).
      if (looksLikeRecordsFile(file, name)) {
        setBusy(null);
        setError(t("fileNeedsNetwork"));
        return;
      }
      await keepOnPhone(file, name);
      return;
    }
    if ("error" in uploaded) {
      setBusy(null);
      setError(uploaded.error === "tooBig" ? t("tooBig") : uploaded.error || t("uploadFailed"));
      return;
    }
    const evidence = uploaded.proof;
    const notices = uploaded.proof.usedOn > 0 ? [t("alreadyUsed")] : [];
    if (readsAsRecords(evidence.contentType)) {
      setBusy("readFile");
      const read = await api(`/api/v1/books/${book.id}/files/${evidence.id}/read`, { method: "POST" }, { waitMs: 100_000 }).catch(() => null);
      setBusy(null);
      if (!read?.ok) {
        // The file stays attached; the person types the record (the day's reads may be used up, or reading is off).
        notices.push((await errorOf(read))?.message ?? t("fileReadFailed"));
        onReady({ mode: "out", values: {}, check: [], evidenceIds: [evidence.id], readingId: null, source: "file", notices });
        return;
      }
      const reading = (await read.json()).data.reading as { records: { id: string; fields: VoiceRecordReading }[]; more: boolean };
      if (!reading.records.length) {
        onReady({ mode: "out", values: {}, check: [], evidenceIds: [evidence.id], readingId: null, source: "file", notices: [...notices, t("fileNoRecords")] });
        return;
      }
      onMany({ evidenceId: evidence.id, name, contentType: evidence.contentType, records: reading.records, more: reading.more, notices });
      return;
    }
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
        {busy === "upload" ? t("uploading") : busy === "read" ? t("reading") : busy === "readFile" ? t("readingFile") : t("pick")}
        {/* A plain input: the styled Input is full width, and even hidden it pushed the page wider than the phone. */}
        <input
          type="file"
          accept={PROOF_ACCEPT}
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
      {/* The camera, plainly: snap the receipt or invoice and it is read like any photo (ADR-140). */}
      <label className={`ml-2 inline-flex cursor-pointer items-center gap-2 rounded-control border border-border px-4 py-2.5 text-sm font-medium ${busy ? "pointer-events-none opacity-60" : ""}`}>
        <Camera className="h-4 w-4" aria-hidden="true" />
        {t("camera")}
        <input
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          aria-label={t("camera")}
          disabled={Boolean(busy)}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void use(file, file.name || "photo.jpg");
          }}
        />
      </label>
      <p className="text-xs text-muted">{t("kinds")}</p>
      <p className="text-xs text-muted">{t("iphoneHelp")}</p>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}

/** The form for a receipt kept on the phone (ADR-128): filled from its reading, or typed with the receipt attached. */
export function prefillFromKept(item: KeptReceipt, currency: string, t: ReturnType<typeof useTranslations>): Prefill {
  const evidenceIds = item.evidenceId ? [item.evidenceId] : [];
  const used = item.usedOn > 0 ? [t("alreadyUsed")] : [];
  if (item.reading) return { ...fromReceipt(item.reading.fields, currency), evidenceIds, readingId: item.reading.id, notices: [...used, ...receiptNotices(item.reading.fields, currency, t)] };
  return { mode: "out", values: {}, check: [], evidenceIds, readingId: null, source: "receipt", notices: [...used, item.reason?.message || t("readFailed")] };
}

function fromReceipt(fields: ReceiptReading, currency: string): Omit<Prefill, "evidenceIds" | "readingId" | "notices"> {
  const check: CheckField[] = [];
  const out = fields.direction.value !== "in";
  if (fields.direction.confidence !== "sure") check.push("kind");
  const amount = fields.amount.value && (!fields.currency.value || fields.currency.value === currency) ? amountText(BigInt(fields.amount.value), currency) : undefined;
  if (fields.amount.confidence !== "sure" || !amount) check.push("amount");
  const { when, capped } = whenFrom(fields.date.value, fields.time.value);
  if (fields.date.confidence !== "sure" || fields.time.confidence === "check" || capped) check.push("when");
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
      const stream = await navigator.mediaDevices.getUserMedia(VOICE_INPUT);
      const media = new MediaRecorder(stream, recorderOptions(type));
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
  const { when, capped } = whenFrom(fields.date.value, null);
  if (fields.date.confidence === "check" || capped) check.push("when");
  if (fields.personName.confidence === "check") check.push("person");
  if (fields.category.confidence === "check") check.push("category");
  if (fields.note.confidence === "check") check.push("note");
  return {
    mode,
    values: {
      amount: fields.amount.value ? amountText(BigInt(fields.amount.value), currency) : undefined,
      when,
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
