"use client";

import { useFormatLocale } from "@/i18n/format-locale";
import { quantityToString } from "@bizora/contracts";
import { buildReview, parseSpokenSale, type ReviewCustomer, type ReviewProduct } from "@bizora/contracts/voice";
import { Button } from "@bizora/ui";
import { Mic, Pause, Square } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatCurrency } from "../i18n/format";
import { track } from "../lib/pilot-events";
import { LiveListener, type LiveProblem } from "../lib/voice/live";

type Card = { id: number; words: string };

type Props = {
  products: ReviewProduct[];
  currency: string;
  customers: ReviewCustomer[];
  options: { canChangePrice: boolean; canGiveCredit: boolean; typedItems: boolean };
  /** One text for each sale said, in order, for the review that checks and confirms each one. */
  onFinish: (sales: string[]) => void;
  onCancel: () => void;
};

const join = (before: string, words: string) => (before ? `${before} ${words}` : words);

/**
 * Several sales said one after another, with the words shown as they are said (ADR-121). "Next sale" starts a new
 * sale; Pause stops listening without ending the sale; Stop ends the go and opens the usual review, one sale at a
 * time. Each sale is read on the phone with the same rules as every voice sale, so nothing here costs AI credits, and
 * nothing is saved until each sale is confirmed.
 */
export default function LiveSales({ products, currency, customers, options, onFinish, onCancel }: Props) {
  const t = useTranslations("sales.voice.live");
  const locale = useFormatLocale();
  const [cards, setCards] = useState<Card[]>([{ id: 1, words: "" }]);
  const [interim, setInterim] = useState("");
  const [listening, setListening] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [problem, setProblem] = useState<LiveProblem | null>(null);
  const next = useRef(2);
  const listener = useRef<LiveListener | null>(null);

  useEffect(() => {
    const live = new LiveListener({
      // New words go to the sale being said: the last card.
      onFinal: (words) => setCards((all) => all.map((card, index) => (index === all.length - 1 ? { ...card, words: join(card.words, words) } : card))),
      onInterim: setInterim,
      onProblem: (found) => {
        setProblem(found);
        setListening(false);
        track("voice.live_problem", found);
      },
    });
    listener.current = live;
    live.start();
    setListening(true);
    track("voice.live_started");
    return () => live.cancel();
  }, []);

  /** What each sale reads as so far: the products found, how many and the total, from the phone's own rules. */
  const readings = useMemo(
    () =>
      cards.map((card) => {
        if (!card.words.trim()) return null;
        const review = buildReview(parseSpokenSale(card.words, { currency }), products, customers, options);
        return {
          lines: review.lines.map((line) => ({
            name: line.product?.name ?? line.spoken.productText ?? "",
            known: line.productStatus === "sure",
            quantity: line.quantity !== null ? quantityToString(line.quantity) : null,
          })),
          total: review.totalMinor,
          customer: review.customer?.name ?? null,
        };
      }),
    [cards, currency, products, customers, options],
  );

  function nextSale() {
    // Words still being worked out stay with the sale they were said for.
    setCards((all) => {
      const last = all[all.length - 1];
      const settled = interim && last ? all.map((card) => (card.id === last.id ? { ...card, words: join(card.words, interim) } : card)) : all;
      return [...settled, { id: next.current++, words: "" }];
    });
    setInterim("");
    track("voice.live_next_sale");
  }

  async function pause() {
    await listener.current?.pause();
    setListening(false);
  }

  function resume() {
    setProblem(null);
    listener.current?.start();
    setListening(true);
  }

  async function stop() {
    setFinishing(true);
    await listener.current?.pause();
    setListening(false);
    setCards((all) => {
      const last = all[all.length - 1];
      const settled = interim && last ? all.map((card) => (card.id === last.id ? { ...card, words: join(card.words, interim) } : card)) : all;
      const sales = settled.map((card) => card.words.trim()).filter(Boolean);
      track("voice.live_stopped", String(sales.length));
      // After this render: the review takes over.
      window.setTimeout(() => onFinish(sales), 0);
      return settled;
    });
    setInterim("");
  }

  function remove(id: number) {
    setCards((all) => {
      const left = all.filter((card) => card.id !== id);
      return left.length > 0 ? left : [{ id: next.current++, words: "" }];
    });
  }

  /** The same customer's two sales become one. */
  function joinWithBefore(id: number) {
    setCards((all) => {
      const at = all.findIndex((card) => card.id === id);
      if (at <= 0) return all;
      const before = all[at - 1]!;
      const merged = { ...before, words: join(before.words, all[at]!.words) };
      return [...all.slice(0, at - 1), merged, ...all.slice(at + 1)];
    });
  }

  const current = cards[cards.length - 1];
  const said = cards.filter((card) => card.words.trim()).length;

  return (
    <div className="space-y-3" data-testid="voice-live">
      <p className={`flex items-center gap-2 text-sm font-medium ${listening ? "" : "text-muted"}`} aria-live="polite" data-testid="voice-live-state">
        {listening ? <span className="inline-block h-3 w-3 shrink-0 animate-pulse rounded-full bg-danger" aria-hidden="true" /> : null}
        {listening ? t("listening") : t("paused")}
      </p>
      {problem ? (
        <p className="rounded-control bg-danger-bg px-3 py-2 text-sm text-danger" role="alert">
          {t(`problem.${problem}`)}
        </p>
      ) : null}

      <ol className="space-y-2" data-testid="voice-live-sales">
        {cards.map((card, index) => {
          const reading = readings[index];
          const isCurrent = card.id === current?.id;
          const words = isCurrent && interim ? join(card.words, interim) : card.words;
          return (
            <li key={card.id} className={`space-y-2 rounded-control border p-3 ${isCurrent && listening ? "border-primary" : "border-border"}`} data-testid="voice-live-sale">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold">{t("sale", { number: index + 1 })}</p>
                <span className="flex shrink-0 gap-3">
                  {index > 0 && card.words.trim() ? (
                    <button type="button" className="min-h-8 text-xs text-primary underline" onClick={() => joinWithBefore(card.id)} data-testid="voice-live-join">
                      {t("join")}
                    </button>
                  ) : null}
                  {card.words.trim() ? (
                    <button type="button" className="min-h-8 text-xs text-danger underline" onClick={() => remove(card.id)} data-testid="voice-live-remove">
                      {t("remove")}
                    </button>
                  ) : null}
                </span>
              </div>
              <p className={`min-h-6 break-words text-base ${words ? "" : "text-muted"}`} data-testid="voice-live-words">
                {card.words}
                {isCurrent && interim ? <span className="text-muted">{card.words ? " " : ""}{interim}</span> : null}
                {!words ? (isCurrent ? t("sayNow") : t("nothingSaid")) : null}
              </p>
              {reading && reading.lines.length > 0 ? (
                <ul className="space-y-0.5 text-sm" data-testid="voice-live-lines">
                  {reading.lines.map((line, at) => (
                    <li key={at} className="flex justify-between gap-3">
                      <span className={`min-w-0 break-words ${line.known ? "" : "text-warning"}`}>
                        {line.name || t("unknownItem")}
                        {line.known ? null : ` (${t("check")})`}
                      </span>
                      <span className="shrink-0 tabular-nums text-muted">{line.quantity ? `× ${line.quantity}` : ""}</span>
                    </li>
                  ))}
                  {reading.total !== null ? (
                    <li className="flex justify-between gap-3 border-t border-border pt-1 font-medium">
                      <span>{reading.customer ? t("totalFor", { name: reading.customer }) : t("total")}</span>
                      <span className="tabular-nums" data-testid="voice-live-total">
                        {formatCurrency(reading.total, currency, locale)}
                      </span>
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="grid grid-cols-2 gap-2">
        <Button type="button" className="col-span-2 w-full justify-center" disabled={finishing || !current?.words.trim()} onClick={nextSale} data-testid="voice-live-next">
          {t("next")}
        </Button>
        {listening ? (
          <Button type="button" variant="secondary" className="w-full justify-center" disabled={finishing} onClick={() => void pause()} data-testid="voice-live-pause">
            <Pause className="mr-2 h-4 w-4" aria-hidden="true" />
            {t("pause")}
          </Button>
        ) : (
          <Button type="button" variant="secondary" className="w-full justify-center" disabled={finishing} onClick={resume} data-testid="voice-live-resume">
            <Mic className="mr-2 h-4 w-4" aria-hidden="true" />
            {t("resume")}
          </Button>
        )}
        <Button type="button" variant="danger" className="w-full justify-center" disabled={finishing || said === 0} onClick={() => void stop()} data-testid="voice-live-stop">
          <Square className="mr-2 h-4 w-4" aria-hidden="true" />
          {t("stop", { count: said })}
        </Button>
      </div>
      <p className="text-xs text-muted">{t("privacy")}</p>
      <button
        type="button"
        className="min-h-11 text-sm text-muted underline underline-offset-2"
        onClick={() => {
          listener.current?.cancel();
          onCancel();
        }}
      >
        {t("cancel")}
      </button>
    </div>
  );
}
