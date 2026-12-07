"use client";

import type { CostRateKey } from "@bizora/contracts";
import { Badge, Button, Card, FormField, Input, Skeleton, useToast } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ReasonDialog } from "@/components/reason-dialog";
import { AdminApiError, adminApi } from "@/lib/admin-api";
import { useCan } from "@/lib/admin-context";
import { lagosToday, usd } from "@/lib/costs";
import { day, when } from "@/lib/format";

type Rate = { key: CostRateKey; usd: string; since: string | null; next: { usd: string; from: string } | null; history: { usd: string; from: string; reason: string | null }[] };
type Fixed = { id: string; name: string; provider: "google" | "other"; monthly_micros: string; starts_on: string; ends_on: string | null; note: string | null };
type Settings = { rates: Rate[]; units: Record<CostRateKey, string>; fixed: Fixed[]; googleBill: { connected: boolean; importedAt: string | null; lastDay: string | null } };

const micrsToText = (micros: string) => {
  const value = BigInt(micros);
  const text = `${value / 1_000_000n}.${(value % 1_000_000n).toString().padStart(6, "0")}`;
  return text.replace(/0+$/, "").replace(/\.$/, "");
};

/** The prices measured activity is costed at, the fixed monthly costs, and Google's bill (ADR-093). */
export default function CostSettingsPage() {
  const t = useTranslations("costs");
  const toast = useToast();
  const canManage = useCan("costs.manage");
  const [data, setData] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Fixed | "new" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => setData(await adminApi<Settings>("/costs/settings")), []);
  useEffect(() => {
    void load();
  }, [load]);

  const fail = (error: unknown) => {
    const message = error instanceof AdminApiError ? (error.fields[0]?.message ?? error.message) : "";
    setProblem(message || t("failed"));
  };

  async function runNow() {
    setBusy(true);
    setProblem(null);
    try {
      const result = await adminApi<{ billLines: number; businessesMeasured: number }>("/costs/run", { method: "POST", body: {} });
      toast.push(t("ran", { lines: result.billLines, businesses: result.businessesMeasured }), "success");
      await load();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  async function setRate(event: FormEvent<HTMLFormElement>, key: CostRateKey) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setProblem(null);
    try {
      const result = await adminApi<{ repriced: number }>("/costs/rates", { method: "POST", body: { key, usd: String(form.get("usd") ?? ""), effectiveFrom: String(form.get("from") ?? ""), reason: String(form.get("reason") ?? "") } });
      toast.push(t("rateSaved", { days: result.repriced }), "success");
      await load();
    } catch (error) {
      fail(error);
    }
  }

  async function saveFixed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      name: String(form.get("name") ?? ""),
      provider: String(form.get("provider") ?? "other"),
      monthlyUsd: String(form.get("monthly") ?? ""),
      startsOn: String(form.get("starts") ?? ""),
      endsOn: String(form.get("ends") ?? "") || null,
      note: String(form.get("note") ?? "") || null,
    };
    setProblem(null);
    try {
      if (editing === "new") await adminApi("/costs/fixed", { method: "POST", body });
      else if (editing) await adminApi(`/costs/fixed/${editing.id}`, { method: "PATCH", body });
      setEditing(null);
      await load();
    } catch (error) {
      fail(error);
    }
  }


  if (!data) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-6">
      <Link href="/costs" className="text-sm text-primary underline-offset-2 hover:underline">
        {t("back")}
      </Link>
      <h1 className="text-2xl font-semibold">{t("settingsTitle")}</h1>
      {problem ? (
        <p className="text-sm text-danger" role="alert">
          {problem}
        </p>
      ) : null}

      <Card className="space-y-2 p-4" data-testid="google-bill">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">{t("googleTitle")}</h2>
          <Badge tone={data.googleBill.connected ? "success" : "warning"}>{data.googleBill.connected ? t("connected") : t("notConnected")}</Badge>
        </div>
        <p className="text-sm text-muted">{data.googleBill.connected ? t("googleConnectedLead") : t("googleSetupLead")}</p>
        {data.googleBill.lastDay ? <p className="text-sm">{t("lastBill", { day: day(data.googleBill.lastDay), at: when(data.googleBill.importedAt) })}</p> : null}
        {canManage ? (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void runNow()}>
            {t("runNow")}
          </Button>
        ) : null}
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="font-semibold">{t("ratesTitle")}</h2>
        <p className="text-sm text-muted">{t("ratesLead")}</p>
        <ul className="divide-y divide-border" data-testid="cost-rates">
          {data.rates.map((rate) => (
            <li key={rate.key} className="space-y-2 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">{t(`rates.${rate.key.replace(".", "_")}`)}</p>
                <p className="tabular-nums">
                  ${rate.usd} <span className="text-sm text-muted">{t("per", { unit: data.units[rate.key] })}</span>
                </p>
              </div>
              <p className="text-xs text-muted">
                {rate.since ? t("since", { day: day(rate.since) }) : null}
                {rate.next ? ` · ${t("nextPrice", { usd: rate.next.usd, day: day(rate.next.from) })}` : ""}
              </p>
              {canManage ? (
                <details>
                  <summary className="cursor-pointer text-sm text-primary">{t("changePrice")}</summary>
                  <form className="mt-2 grid gap-2 sm:grid-cols-[8rem_10rem_1fr_auto] sm:items-end" onSubmit={(event) => void setRate(event, rate.key)}>
                    <FormField id={`usd-${rate.key}`} label={t("priceUsd")}>
                      <Input id={`usd-${rate.key}`} name="usd" inputMode="decimal" defaultValue={rate.usd} required />
                    </FormField>
                    <FormField id={`from-${rate.key}`} label={t("fromDay")}>
                      <Input id={`from-${rate.key}`} name="from" type="date" defaultValue={lagosToday()} required />
                    </FormField>
                    <FormField id={`reason-${rate.key}`} label={t("why")}>
                      <Input id={`reason-${rate.key}`} name="reason" required minLength={3} maxLength={300} />
                    </FormField>
                    <Button type="submit" size="sm">
                      {t("save")}
                    </Button>
                  </form>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{t("fixedTitle")}</h2>
          {canManage && editing === null ? (
            <Button type="button" size="sm" onClick={() => setEditing("new")}>
              {t("addFixed")}
            </Button>
          ) : null}
        </div>
        <p className="text-sm text-muted">{t("fixedLead")}</p>
        {editing ? (
          <form className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2" onSubmit={(event) => void saveFixed(event)} data-testid="fixed-form">
            <FormField id="fixed-name" label={t("fixedName")}>
              <Input id="fixed-name" name="name" required defaultValue={editing === "new" ? "" : editing.name} />
            </FormField>
            <label className="text-sm">
              <span className="block font-medium">{t("paidTo")}</span>
              <select name="provider" defaultValue={editing === "new" ? "other" : editing.provider} className="mt-1 min-h-11 w-full rounded-control border border-border bg-background px-3">
                <option value="other">{t("providers.other")}</option>
                <option value="google">{t("providers.google")}</option>
              </select>
            </label>
            <FormField id="fixed-monthly" label={t("monthlyUsd")}>
              <Input id="fixed-monthly" name="monthly" inputMode="decimal" required defaultValue={editing === "new" ? "" : micrsToText(editing.monthly_micros)} />
            </FormField>
            <FormField id="fixed-starts" label={t("startsOn")}>
              <Input id="fixed-starts" name="starts" type="date" required defaultValue={editing === "new" ? lagosToday() : editing.starts_on} />
            </FormField>
            <FormField id="fixed-ends" label={t("endsOn")}>
              <Input id="fixed-ends" name="ends" type="date" defaultValue={editing === "new" ? "" : (editing.ends_on ?? "")} />
            </FormField>
            <FormField id="fixed-note" label={t("note")}>
              <Input id="fixed-note" name="note" maxLength={300} defaultValue={editing === "new" ? "" : (editing.note ?? "")} />
            </FormField>
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" size="sm">
                {t("save")}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
                {t("cancel")}
              </Button>
            </div>
          </form>
        ) : null}
        {data.fixed.length === 0 ? (
          <p className="text-sm text-muted">{t("fixedNone")}</p>
        ) : (
          <ul className="divide-y divide-border text-sm" data-testid="fixed-list">
            {data.fixed.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{item.name}</span> <span className="text-muted">· {t(`providers.${item.provider}`)}</span>
                  <span className="block text-xs text-muted">
                    {item.ends_on ? t("fromTo", { start: day(item.starts_on), end: day(item.ends_on) }) : t("fromOn", { start: day(item.starts_on) })}
                    {item.note ? ` · ${item.note}` : ""}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="tabular-nums">{t("perMonth", { amount: usd(item.monthly_micros) })}</span>
                  {canManage ? (
                    <>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(item)}>
                        {t("edit")}
                      </Button>
                      <ReasonDialog
                        title={t("removeTitle", { name: item.name })}
                        description={t("removeDescription")}
                        done={t("removed")}
                        danger
                        trigger={
                          <Button type="button" size="sm" variant="ghost">
                            {t("remove")}
                          </Button>
                        }
                        onConfirm={async (reason) => {
                          await adminApi(`/costs/fixed/${item.id}`, { method: "DELETE", body: { reason } });
                          await load();
                        }}
                      />
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
