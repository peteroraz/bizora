"use client";

import { buildHelpIndex, helpFor, screenToOpen, searchHelp, type HelpAnswer, type HelpEntry, type HelpIndex } from "@bizora/help/search";
import { Button, Card, Input } from "@bizora/ui";
import { ExternalLink, Sparkles, ThumbsDown, ThumbsUp } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { navAllowed } from "../lib/access";
import { useAccess } from "../lib/access-context";
import { api } from "../lib/api";
import { HelpMarkdown } from "./help-markdown";

type Turn = {
  key: number;
  question: string;
  answers: HelpAnswer[];
  /** The article shown: the best answer, or another one the person picked. */
  shown: HelpAnswer | null;
  recordId: string | null;
  feedback: "yes" | "no" | null;
  whole: boolean;
};

const ROLES = ["OWNER", "ADMINISTRATOR", "MANAGER", "SALES", "CASHIER", "INVENTORY", "ACCOUNTANT", "AUDITOR", "EMPLOYEE"] as const;

/**
 * Basic Zora (ADR-096): answers "how do I…" questions from Bukzora's help articles, on the phone, with no AI. It
 * answers for the person: only parts of the app they see, for their kind of business, and it says who can do what
 * their role cannot. It shows the part of the article that answers, with the screen to open. Each question is sent
 * to Bukzora, with how sure the answer was and whether it helped, so missing help can be written.
 */
export function Zora({ from, onAskSupport }: { from?: string | undefined; onAskSupport: (question: string) => void }) {
  const t = useTranslations("zora");
  const roleName = useTranslations("roles");
  const access = useAccess();
  const [index, setIndex] = useState<HelpIndex | null>(null);
  const [failed, setFailed] = useState(false);
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const counter = useRef(0);
  const end = useRef<HTMLDivElement>(null);

  // The articles load after this screen opens, in their own file.
  useEffect(() => {
    let cancelled = false;
    import("@bizora/help/articles.json")
      .then((bundle) => {
        if (cancelled) return;
        const articles = ((bundle as { default?: { articles: HelpEntry[] } }).default ?? (bundle as unknown as { articles: HelpEntry[] })).articles;
        setIndex(buildHelpIndex(helpFor(articles, "business")));
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const asker = useMemo(
    () => ({
      role: access.role ?? null,
      businessType: access.businessType ?? null,
      modules: access.modules ? access.modules.filter((id) => navAllowed(access, id)) : null,
    }),
    [access],
  );

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [turns.length]);

  function ask(text: string) {
    const asked = text.trim();
    if (!index || asked.length < 2) return;
    const answers = searchHelp(index, asked, asker, 3);
    const best = answers[0] ?? null;
    const key = (counter.current += 1);
    setTurns((current) => [...current.slice(-9), { key, question: asked, answers, shown: best && best.confidence !== "unsure" ? best : null, recordId: null, feedback: null, whole: false }]);
    setQuestion("");
    void api("/api/v1/zora/questions", {
      method: "POST",
      body: JSON.stringify({ question: asked.slice(0, 300), articleId: best?.article.id ?? null, confidence: best?.confidence ?? "none", ...(from ? { page: from } : {}) }),
    })
      .then(async (response) => (response.ok ? ((await response.json()).data.id as string | null) : null))
      .then((id) => id && setTurns((current) => current.map((turn) => (turn.key === key ? { ...turn, recordId: id } : turn))))
      .catch(() => undefined);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    ask(question);
  }

  function update(key: number, change: Partial<Turn>) {
    setTurns((current) => current.map((turn) => (turn.key === key ? { ...turn, ...change } : turn)));
  }

  function feedback(turn: Turn, helpful: boolean) {
    update(turn.key, { feedback: helpful ? "yes" : "no" });
    if (turn.recordId) void api(`/api/v1/zora/questions/${turn.recordId}/feedback`, { method: "POST", body: JSON.stringify({ helpful }) }).catch(() => undefined);
  }

  const suggestions = (() => {
    const role = (ROLES as readonly string[]).includes(access.role ?? "") ? (access.role as string) : "OWNER";
    return t.raw(`suggestions.${role}`) as string[];
  })();
  const firstName = access.personName?.trim().split(/\s+/)[0];

  return (
    <Card className="space-y-4 p-4" data-testid="zora">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-pill bg-primary text-primary-fg" aria-hidden="true">
          <Sparkles className="h-5 w-5" />
        </span>
        <div>
          <h2 className="font-semibold">{t("title")}</h2>
          <p className="text-sm text-muted">{firstName ? t("hello", { name: firstName, business: access.businessName ?? t("yourBusiness") }) : t("helloNoName")}</p>
        </div>
      </div>

      <div className="space-y-4" aria-live="polite">
        {turns.map((turn) => (
          <div key={turn.key} className="space-y-2" data-testid="zora-turn">
            <p className="ml-auto w-fit max-w-[85%] rounded-card bg-primary px-3 py-2 text-sm text-primary-fg">{turn.question}</p>
            <Answer
              turn={turn}
              roleName={(role) => ((ROLES as readonly string[]).includes(role) ? roleName(role) : role)}
              onPick={(answer) => update(turn.key, { shown: answer, whole: false })}
              onWhole={() => update(turn.key, { whole: !turn.whole })}
              onFeedback={(helpful) => feedback(turn, helpful)}
              onAskSupport={() => onAskSupport(turn.question)}
            />
          </div>
        ))}
        <div ref={end} />
      </div>

      {turns.length === 0 ? (
        <div className="flex flex-wrap gap-2" aria-label={t("tryAsking")}>
          {suggestions.map((suggestion) => (
            <Button key={suggestion} type="button" size="sm" variant="outline" disabled={!index} onClick={() => ask(suggestion)}>
              {suggestion}
            </Button>
          ))}
        </div>
      ) : null}

      {failed ? <p className="text-sm text-danger">{t("loadFailed")}</p> : null}
      <form className="flex gap-2" onSubmit={submit}>
        <label htmlFor="zora-question" className="sr-only">
          {t("label")}
        </label>
        <Input id="zora-question" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder={t("placeholder")} maxLength={300} autoComplete="off" />
        <Button type="submit" disabled={!index || question.trim().length < 2}>
          {t("ask")}
        </Button>
      </form>
      <p className="text-xs text-muted">{t("privacy")}</p>
    </Card>
  );
}

function Answer({
  turn,
  roleName,
  onPick,
  onWhole,
  onFeedback,
  onAskSupport,
}: {
  turn: Turn;
  roleName: (role: string) => string;
  onPick: (answer: HelpAnswer) => void;
  onWhole: () => void;
  onFeedback: (helpful: boolean) => void;
  onAskSupport: () => void;
}) {
  const t = useTranslations("zora");
  const shown = turn.shown;
  const others = turn.answers.filter((answer) => answer.article.id !== shown?.article.id);

  if (turn.answers.length === 0) {
    return (
      <div className="space-y-2 rounded-card border border-border p-3 text-sm" data-testid="zora-answer">
        <p>{t("noAnswer")}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={onAskSupport}>
            {t("askSupport")}
          </Button>
          <a href="/guide" target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-control px-3 text-sm font-medium text-primary hover:bg-secondary">
            {t("allGuides")}
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      </div>
    );
  }

  if (!shown) {
    return (
      <div className="space-y-2 rounded-card border border-border p-3 text-sm" data-testid="zora-answer">
        <p>{t("notSure")}</p>
        {/* ADR-099: each choice with its plain answer, so the person may not need to open it. */}
        <ul className="space-y-2">
          {turn.answers.map((answer) => (
            <li key={answer.article.id}>
              <button type="button" className="w-full rounded-control border border-border p-2 text-left hover:bg-secondary" onClick={() => onPick(answer)} data-testid="zora-choice">
                <span className="block font-medium text-primary">{answer.article.title}</span>
                <span className="mt-0.5 block text-muted">{answer.article.short}</span>
              </button>
            </li>
          ))}
        </ul>
        <Button type="button" size="sm" variant="outline" onClick={onAskSupport}>
          {t("askSupport")}
        </Button>
      </div>
    );
  }

  const screen = screenToOpen(shown.article);
  const roles = shown.article.roles === "all" ? [] : (shown.article.roles as readonly string[]);
  return (
    <div className="space-y-3 rounded-card border border-border p-3" data-testid="zora-answer">
      <h3 className="font-semibold">{shown.article.title}</h3>
      {!shown.allowed ? (
        <p className="rounded-control bg-warning/10 p-2 text-sm" role="note">
          {t("notYourRole", { roles: roles.map(roleName).join(", ") })}
        </p>
      ) : null}
      {/* ADR-099: the plain answer first, in a sentence or two; the steps follow. */}
      <p className="rounded-control bg-primary/5 p-3 text-sm" data-testid="zora-short">
        <span className="font-semibold">{t("inShort")}</span> {shown.article.short}
      </p>
      {turn.whole ? (
        <HelpMarkdown markdown={shown.article.body} />
      ) : shown.section ? (
        <HelpMarkdown markdown={`${shown.section.heading ? `## ${shown.section.heading}\n\n` : ""}${shown.section.markdown}`} />
      ) : shown.intro ? (
        <HelpMarkdown markdown={shown.intro} />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {screen && shown.allowed ? (
          <Link href={screen} className="inline-flex min-h-9 items-center gap-1 rounded-control bg-primary px-3 text-sm font-medium text-primary-fg">
            {t("open")}
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        ) : null}
        <Button type="button" size="sm" variant="ghost" onClick={onWhole}>
          {turn.whole ? t("showLess") : t("readAll")}
        </Button>
        <a href={`/guide/${shown.article.id}`} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-control px-3 text-sm font-medium text-primary hover:bg-secondary" data-testid="zora-full-guide">
          {t("fullGuide")}
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>
      {others.length > 0 ? (
        <div className="text-sm">
          <p className="text-muted">{t("others")}</p>
          <ul className="mt-1 space-y-1">
            {others.map((answer) => (
              <li key={answer.article.id}>
                <button type="button" className="text-left text-primary underline-offset-2 hover:underline" onClick={() => onPick(answer)}>
                  {answer.article.title}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {turn.feedback === null ? (
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted">{t("helped")}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => onFeedback(true)} aria-label={t("yes")}>
            <ThumbsUp className="h-4 w-4" aria-hidden="true" /> {t("yes")}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => onFeedback(false)} aria-label={t("no")}>
            <ThumbsDown className="h-4 w-4" aria-hidden="true" /> {t("no")}
          </Button>
        </div>
      ) : turn.feedback === "yes" ? (
        <p className="text-sm text-muted">{t("thanks")}</p>
      ) : (
        <div className="space-y-2 text-sm">
          <p>{t("sorry")}</p>
          <Button type="button" size="sm" variant="outline" onClick={onAskSupport}>
            {t("askSupport")}
          </Button>
        </div>
      )}
    </div>
  );
}
