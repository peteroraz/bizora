"use client";

import { Badge, Button, Input, Textarea } from "@bizora/ui";
import { X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useCan } from "@/components/admin-shell";
import { Section } from "@/components/section";
import { AdminApiError, adminApi } from "@/lib/admin-api";
import { caseTone, type CaseStatus } from "@/lib/cases";
import { when } from "@/lib/format";

type Support = {
  tags: string[];
  notes: { id: string; body: string; at: string; author: string }[];
  cases: { id: string; reference: string; title: string; status: CaseStatus; updatedAt: string }[];
};

/** Support's own view of a business (ADR-085): tags, shared notes and cases, and opening a new case. */
export function SupportPanel({ businessId }: { businessId: string }) {
  const t = useTranslations("cases");
  const errors = useTranslations("errors");
  const canRead = useCan("cases.read");
  const canAct = useCan("cases.act");
  const router = useRouter();
  const [support, setSupport] = useState<Support | null>(null);
  const [tag, setTag] = useState("");
  const [note, setNote] = useState("");
  const [opening, setOpening] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    setSupport(await adminApi<Support>(`/businesses/${businessId}/support`).catch(() => null));
  }, [businessId]);

  useEffect(() => {
    if (canRead) void load();
  }, [canRead, load]);

  async function act(run: () => Promise<Support>) {
    setBusy(true);
    setProblem(null);
    try {
      setSupport(await run());
      return true;
    } catch (error) {
      setProblem(error instanceof AdminApiError && error.message ? error.message : errors("generic"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function openCase() {
    setBusy(true);
    setProblem(null);
    try {
      const created = await adminApi<{ case: { id: string } }>("/cases", { method: "POST", body: { businessId, title } });
      router.push(`/cases/${created.case.id}`);
    } catch (error) {
      setProblem(error instanceof AdminApiError && error.message ? error.message : errors("generic"));
      setBusy(false);
    }
  }

  if (!canRead || !support) return null;

  return (
    <Section
      title={t("support")}
      aside={
        canAct && !opening ? (
          <Button size="sm" variant="outline" onClick={() => setOpening(true)}>
            {t("openCase")}
          </Button>
        ) : null
      }
    >
      {opening ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 space-y-1 text-sm">
            <span className="block font-medium">{t("caseTitle")}</span>
            <Input value={title} maxLength={160} onChange={(event) => setTitle(event.target.value)} />
          </label>
          <Button disabled={busy || title.trim().length < 3} onClick={() => void openCase()}>
            {t("openCase")}
          </Button>
          <Button variant="ghost" onClick={() => setOpening(false)}>
            {t("cancel")}
          </Button>
        </div>
      ) : null}

      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t("tags")}</h3>
        <div className="flex flex-wrap items-center gap-2">
          {support.tags.length === 0 ? <span className="text-sm text-muted">{t("noTags")}</span> : null}
          {support.tags.map((name) => (
            <span key={name} className="inline-flex items-center gap-1 rounded-pill border border-border px-3 py-1 text-sm">
              {name}
              {canAct ? (
                <button type="button" aria-label={t("removeTag", { tag: name })} disabled={busy} onClick={() => void act(() => adminApi<Support>(`/businesses/${businessId}/tags/${encodeURIComponent(name)}`, { method: "DELETE" }))}>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </span>
          ))}
          {canAct ? (
            <form
              className="inline-flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void act(() => adminApi<Support>(`/businesses/${businessId}/tags`, { method: "POST", body: { tag } })).then((done) => done && setTag(""));
              }}
            >
              <Input aria-label={t("addTag")} placeholder={t("addTag")} value={tag} maxLength={40} className="h-10 w-40" onChange={(event) => setTag(event.target.value)} />
              <Button type="submit" size="sm" variant="outline" disabled={busy || tag.trim().length < 2}>
                {t("add")}
              </Button>
            </form>
          ) : null}
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t("cases")}</h3>
        {support.cases.length === 0 ? <p className="text-sm text-muted">{t("noCases")}</p> : null}
        <ul className="space-y-1 text-sm">
          {support.cases.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2">
              <Badge tone={caseTone[item.status]}>{t(`status.${item.status}`)}</Badge>
              <Link href={`/cases/${item.id}`} className="text-primary underline-offset-2 hover:underline">
                {item.reference} · {item.title}
              </Link>
              <span className="text-muted">{when(item.updatedAt)}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t("businessNotes")}</h3>
        {support.notes.length === 0 ? <p className="text-sm text-muted">{t("noNotes")}</p> : null}
        <ol className="space-y-2">
          {support.notes.map((entry) => (
            <li key={entry.id} className="rounded-card border border-border p-3 text-sm">
              <p className="text-muted">{t("notedBy", { name: entry.author, when: when(entry.at) })}</p>
              <p className="whitespace-pre-line">{entry.body}</p>
            </li>
          ))}
        </ol>
        {canAct ? (
          <div className="space-y-2">
            <Textarea aria-label={t("noteLabel")} rows={3} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
            <Button size="sm" disabled={busy || note.trim().length < 2} onClick={() => void act(() => adminApi<Support>(`/businesses/${businessId}/notes`, { method: "POST", body: { body: note } })).then((done) => done && setNote(""))}>
              {t("addNote")}
            </Button>
          </div>
        ) : null}
      </div>
      {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : null}
    </Section>
  );
}
