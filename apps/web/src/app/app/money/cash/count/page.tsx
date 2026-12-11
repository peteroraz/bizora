"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { IDEMPOTENCY_HEADER, Permission, parseAmount, uuidv7 } from "@bizora/contracts";
import { Button, Card, FormField, PageHeader } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { BackLink } from "../../../../../components/action-link";
import { RequireAccess } from "../../../../../components/require-access";
import { AmountInput, SentenceInput } from "../../../../../components/typing";
import { formatCurrency } from "../../../../../i18n/format";
import { can } from "../../../../../lib/access";
import { useAccess, usePlace } from "../../../../../lib/access-context";
import { api } from "../../../../../lib/api";
import { type Profit, problemOf } from "../../../../../lib/money-client";

/**
 * Counting a drawer (ADR-028). The person counting enters what they counted without seeing what was expected (a
 * blind count). Those who may see the expected cash are told straight away whether it matches.
 */
function CountScreen() {
  const t = useTranslations("money");
  const locale = useFormatLocale();
  const access = useAccess();
  const place = usePlace();
  const seesExpected = can(access, Permission.CASH_EXPECTED_READ);
  // ADR-075: the end-of-day count is a good moment to confirm the day's expenses.
  const confirmsExpenses = can(access, Permission.REPORTS_PROFIT_READ) && can(access, Permission.EXPENSES_RECORD);
  const [shop, setShop] = useState<string | null>(null);
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [id, setId] = useState(() => uuidv7());

  useEffect(() => {
    setShop(new URLSearchParams(window.location.search).get("shop"));
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setResult(null);
    const minor = parseAmount(counted || "0", place.currency);
    if (minor === null) return setError(t("invalidAmount"));
    setPending(true);
    try {
      const response = await api("/api/v1/money/cash-counts", {
        method: "POST",
        headers: { [IDEMPOTENCY_HEADER]: id },
        body: JSON.stringify({ id, countedMinor: minor.toString(), ...(shop ? { branchId: shop } : {}), ...(note.trim() ? { note: note.trim() } : {}) }),
      });
      if (!response.ok) {
        setError(await problemOf(response, t("failed")));
        return;
      }
      const count = (await response.json()).data.count as { differenceMinor?: string };
      const difference = count.differenceMinor === undefined ? null : BigInt(count.differenceMinor);
      const amount = (value: bigint) => formatCurrency(value < 0n ? -value : value, place.currency, locale);
      setResult(
        difference === null
          ? t("cash.countSaved")
          : difference < 0n
            ? t("cash.countResultShort", { amount: amount(difference) })
            : difference > 0n
              ? t("cash.countResultOver", { amount: amount(difference) })
              : t("cash.countResultMatch"),
      );
      setCounted("");
      setNote("");
      // A new count starts fresh.
      setId(uuidv7());
    } catch {
      setError(t("failed"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <BackLink href={seesExpected ? "/app/money/cash" : "/app/money"}>{t("back")}</BackLink>
      <PageHeader title={t("countTitle")} intro={t("countLead")} />
      {result ? (
        <p className="rounded-card border border-success bg-success-bg px-4 py-3 text-sm text-success" role="status" data-testid="count-result">
          {result}
        </p>
      ) : null}
      {result && confirmsExpenses ? <ExpensesPrompt shop={shop} /> : null}
      <Card>
        <form className="space-y-4" onSubmit={(event) => void save(event)}>
          <FormField id="count-amount" label={t("cash.counted")} hint={t("cash.countedHint")}>
            <AmountInput currency={place.currency} id="count-amount" value={counted} onChange={(event) => setCounted(event.target.value)} required />
          </FormField>
          <FormField id="count-note" label={t("note")} hint={t("noteHint")}>
            <SentenceInput id="count-note" value={note} maxLength={240} onChange={(event) => setNote(event.target.value)} />
          </FormField>
          {error ? (
            <p className="text-sm font-medium text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={pending}>
            {pending ? t("saving") : t("save")}
          </Button>
        </form>
      </Card>
    </div>
  );
}

/** After a count: confirm that today's expenses for this shop are all recorded, or that there were none (ADR-075). */
function ExpensesPrompt({ shop }: { shop: string | null }) {
  const t = useTranslations("readiness");
  const [day, setDay] = useState<{ date: string; hadExpenses: boolean } | null>(null);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void api(`/api/v1/money/profit${shop ? `?branchId=${shop}` : ""}`)
      .then(async (response) => {
        if (!response.ok) return;
        const profit = (await response.json()).data as Profit;
        if (profit.readiness?.canConfirm && profit.readiness.expensesNotConfirmed.some((entry) => entry.days.includes(profit.to))) {
          setDay({ date: profit.to, hadExpenses: profit.expensesMinor !== "0" });
        }
      })
      .catch(() => undefined);
  }, [shop]);

  async function confirm(date: string) {
    setFailed(false);
    const response = await api("/api/v1/money/expense-confirmations", { method: "POST", body: JSON.stringify({ period: "day", date, ...(shop ? { branchId: shop } : {}) }) }).catch(() => null);
    if (response?.ok) setDone(true);
    else setFailed(true);
  }

  if (!day) return null;
  return (
    <Card data-testid="count-expenses-prompt">
      {done ? (
        <p className="text-sm" role="status">
          {t("countDone")}
        </p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm">{t("countAsk")}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => void confirm(day.date)}>
              {day.hadExpenses ? t("confirmDayAll") : t("confirmDayNone")}
            </Button>
            <a href="/app/money/expenses/new" className="inline-flex min-h-11 items-center px-2 text-sm text-primary">
              {t("recordExpense")}
            </a>
          </div>
          {failed ? (
            <p className="text-sm text-danger" role="alert">
              {t("confirmFailed")}
            </p>
          ) : null}
        </div>
      )}
    </Card>
  );
}

export default function CountPage() {
  return (
    <RequireAccess anyOf={[Permission.CASH_CLOSE]}>
      <CountScreen />
    </RequireAccess>
  );
}
