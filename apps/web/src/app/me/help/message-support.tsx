"use client";

import { Badge, Button, Card, FormField, Textarea, useToast } from "@bizora/ui";
import { ImagePlus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { api } from "../../../lib/api";
import { screenshotToUpload } from "../../../lib/capture-client";
import { waiting } from "../../../lib/offline/books-outbox";
import { useMe } from "../me-context";

type Message = {
  id: string;
  reference: string;
  kind: "problem" | "idea";
  message: string;
  sentAt: string;
  status: "open" | "waiting" | "solved";
  replies: { body: string; at: string }[];
};

const tone = { open: "warning", waiting: "info", solved: "success" } as const;
const when = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

export type MessageSupportHandle = { ask: (question: string) => void };

/**
 * Message Bukzora (ADR-130): a problem or an idea from My Books, with an optional screenshot, to Bukzora support's
 * inbox. With it go the screen, whether the phone was online and how many records wait to send. Below, the person's
 * own messages and Bukzora's replies, which also arrive as a My Books notification.
 */
export const MessageSupport = forwardRef<MessageSupportHandle>(function MessageSupport(_props, ref) {
  const t = useTranslations("me.help.support");
  const me = useMe();
  const toast = useToast();
  const [kind, setKind] = useState<"problem" | "idea">("problem");
  const [message, setMessage] = useState("");
  const [picture, setPicture] = useState<{ contentType: "image/jpeg"; dataBase64: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => ({
    ask: (question: string) => {
      setKind("problem");
      setMessage(t("fromSearch", { question }));
      card.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      window.setTimeout(() => document.getElementById("me-support-message")?.focus(), 300);
    },
  }));

  const load = useCallback(async () => {
    const response = await api("/api/v1/me/support/reports", {}, { background: true }).catch(() => null);
    setMessages(response?.ok ? ((await response.json()).data.items as Message[]) : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // From a reply's notification (#messages): the list loads after the page, so go there once it has.
  useEffect(() => {
    if (messages && window.location.hash === "#messages") document.getElementById("messages")?.scrollIntoView?.({ block: "start" });
  }, [messages]);

  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    const upload = await screenshotToUpload(chosen).catch(() => null);
    if (!upload) {
      setProblem(t("pictureFailed"));
      return;
    }
    setProblem(null);
    setPicture(upload);
  }

  async function send() {
    setBusy(true);
    setProblem(null);
    try {
      const pending = await waiting(me.user.id)
        .then((items) => items.filter((item) => item.status === "pending").length)
        .catch(() => undefined);
      const response = await api("/api/v1/me/support/reports", {
        method: "POST",
        body: JSON.stringify({
          kind,
          message,
          page: "/me/help",
          online: navigator.onLine,
          waitingOffline: pending,
          screenshot: picture ?? undefined,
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
    <div className="space-y-6">
      <div ref={card} className="scroll-mt-20">
        <Card className="space-y-4" data-testid="me-support">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">{t("title")}</h2>
            <p className="text-sm text-muted">{t("lead")}</p>
          </div>
          <div role="radiogroup" aria-label={t("kindLabel")} className="flex flex-wrap gap-2">
            {(["problem", "idea"] as const).map((choice) => (
              <Button key={choice} type="button" size="sm" role="radio" aria-checked={kind === choice} variant={kind === choice ? "primary" : "outline"} onClick={() => setKind(choice)}>
                {t(`kind.${choice}`)}
              </Button>
            ))}
          </div>
          <FormField id="me-support-message" label={t(`messageLabel.${kind}`)} hint={t(`messageHint.${kind}`)}>
            <Textarea id="me-support-message" aria-describedby="me-support-message-hint" value={message} maxLength={1000} rows={4} onChange={(event) => setMessage(event.target.value)} />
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

      <section id="messages" className="scroll-mt-20 space-y-3" aria-labelledby="me-support-mine">
        <h2 id="me-support-mine" className="text-lg font-semibold">
          {t("mine")}
        </h2>
        {messages === null ? null : messages.length === 0 ? (
          <p className="text-sm text-muted">{t("none")}</p>
        ) : (
          messages.map((item) => (
            <Card key={item.id} className="space-y-2" data-testid="me-support-message">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-muted">
                  {item.reference} · {when(item.sentAt)}
                </span>
                <Badge tone={tone[item.status]}>{t(`status.${item.status}`)}</Badge>
              </div>
              <p className="whitespace-pre-line">{item.message}</p>
              {item.replies.map((reply) => (
                <div key={reply.at} className="rounded-card border border-border bg-secondary p-3 text-sm">
                  <p className="font-medium">{t("reply", { when: when(reply.at) })}</p>
                  <p className="whitespace-pre-line">{reply.body}</p>
                </div>
              ))}
            </Card>
          ))
        )}
      </section>
    </div>
  );
});
