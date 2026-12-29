"use client";

import { Badge, Button, buttonVariants, Card, EmptyState, FormField, Input, PageHeader, Skeleton } from "@bizora/ui";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency, formatDay } from "@/i18n/format";
import { api } from "../../../../../lib/api";
import { GroupOffline, useGroup } from "../../group-data";

type ToAdd = { memberId: string; memberNo: number; name: string; status: string; roundId: string; roundNumber: number; dueOn: string; graceDays: number; unpaidMinor: string; penaltyMinor: string; waiting: boolean };
type Penalty = {
  id: string;
  member: { id: string; memberNo: number; name: string };
  round: { id: string; number: number; dueOn: string };
  amountMinor: string;
  paidMinor: string;
  dueMinor: string;
  status: "owed" | "paid" | "waived";
  addedBy: string | null;
  waiver: { status: "requested" | "waived"; reason: string | null; requestedBy: string | null; byMe: boolean; decidedBy: string | null } | null;
};
type PenaltiesView = { today: string; rules: { amountMinor: string; graceDays: number }; toAdd: ToAdd[]; items: Penalty[]; totals: { toAdd: number; owedMinor: string; owed: number; waiverAsked: number } };
const TABS = ["add", "owed", "paid", "waived"] as const;
type Tab = (typeof TABS)[number];

/**
 * Penalties (ADR-137): rounds not paid by the end of the rules' days of grace, for the treasurer to add the penalty;
 * the penalties owed, paid and waived. Never added by itself; waived only with a reason, by a second officer when the
 * rules want two.
 */
function Penalties() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const t = useTranslations("me.groups.penalties");
  const groups = useTranslations("me.groups");
  const locale = useFormatLocale();
  const { view, reload } = useGroup(id);
  const memberId = search.get("memberId");
  const [data, setData] = useState<PenaltiesView | "offline" | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const chosen = search.get("tab");
  // With nothing to add, it opens on what is owed.
  const fallback: Tab = data && data !== "offline" && data.toAdd.length === 0 && data.items.length ? "owed" : "add";
  const tab: Tab = (TABS as readonly string[]).includes(chosen ?? "") ? (chosen as Tab) : fallback;

  const load = useCallback(async () => {
    const response = await api(`/api/v1/groups/${id}/penalties${memberId ? `?memberId=${memberId}` : ""}`).catch(() => null);
    setData(!response || response.status >= 500 ? "offline" : response.ok ? ((await response.json()).data as PenaltiesView) : null);
  }, [id, memberId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (view === null) return <Skeleton className="h-60 w-full" />;
  if (view === "offline" || data === "offline") {
    return (
      <GroupOffline
        onRetry={() => {
          void reload();
          void load();
        }}
      />
    );
  }
  if (view === "missing" || !view.group.permissions.includes("coop.members.read")) {
    return (
      <Card className="space-y-3">
        <p>{groups("missing")}</p>
        <Link href="/me/groups" className={buttonVariants({ variant: "secondary" })}>
          {groups("back")}
        </Link>
      </Card>
    );
  }
  const { group } = view;
  const canCharge = group.permissions.includes("coop.verify");
  const money = (minor: string) => formatCurrency(BigInt(minor), group.currency, locale);
  const go = (next: Tab) => router.replace(`/me/groups/${id}/penalties?tab=${next}${memberId ? `&memberId=${memberId}` : ""}`);

  async function add(rows: ToAdd[]) {
    setBusy(true);
    setMessage(null);
    const response = await api(`/api/v1/groups/${id}/penalties`, { method: "POST", body: JSON.stringify({ items: rows.map((row) => ({ memberId: row.memberId, roundId: row.roundId })) }) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok) return setMessage({ text: payload?.error?.message ?? t("failed"), error: true });
    const added = payload.data.added as { amountMinor: string }[];
    const total = added.reduce((sum, item) => sum + BigInt(item.amountMinor), 0n).toString();
    setMessage({ text: added.length ? t("addedNow", { count: added.length, amount: money(total) }) : t("addedNone"), error: false });
    void load();
  }

  async function act(penalty: Penalty, action: "waive" | "decline", body: object = {}) {
    setBusy(true);
    setMessage(null);
    const response = await api(`/api/v1/groups/${id}/penalties/${penalty.id}/${action}`, { method: "POST", body: JSON.stringify(body) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok) return setMessage({ text: payload?.error?.message ?? t("failed"), error: true });
    setAsking(null);
    setReason("");
    const name = penalty.member.name;
    setMessage({ text: action === "decline" ? t("declinedNow", { name }) : payload.data.state === "requested" ? t("waiveAsked") : t("waivedNow", { name, amount: money(penalty.dueMinor) }), error: false });
    void load();
  }

  const items = data ? data.items.filter((item) => item.status === tab) : [];
  const ready = data ? data.toAdd.filter((row) => !row.waiting) : [];
  const count = (value: Tab) => (!data ? null : value === "add" ? data.totals.toAdd : data.items.filter((item) => item.status === value).length);

  return (
    <>
      <Link href={memberId ? `/me/groups/${id}/members/${memberId}` : `/me/groups/${id}`} className="text-sm text-primary underline-offset-2 hover:underline">
        {groups("members.back", { name: group.name })}
      </Link>
      <PageHeader title={t("title")} description={group.name} />
      {data ? (
        <p className="text-sm" data-testid="penalty-rules">
          {BigInt(data.rules.amountMinor) > 0n ? t("rulesNow", { amount: money(data.rules.amountMinor), days: data.rules.graceDays }) : t("rulesNone")}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2" role="group" aria-label={t("tabsLabel")}>
        {TABS.map((value) => (
          <Button key={value} size="sm" variant={tab === value ? "primary" : "outline"} aria-pressed={tab === value} onClick={() => go(value)}>
            {t(`tabs.${value}`)}
            {count(value) !== null ? ` (${count(value)})` : ""}
          </Button>
        ))}
      </div>
      {message ? (
        <p className={message.error ? "text-sm text-danger" : "text-sm text-success"} role={message.error ? "alert" : "status"}>
          {message.text}
        </p>
      ) : null}

      {data === null ? (
        <Skeleton className="h-40 w-full" />
      ) : tab === "add" ? (
        data.toAdd.length === 0 ? (
          <EmptyState title={t("empty.add")} description={t("empty.addLead")} />
        ) : (
          <>
            {canCharge && ready.length > 1 ? (
              <Button disabled={busy} onClick={() => void add(ready)} data-testid="penalty-add-all">
                {t("addAll", { count: ready.length, amount: money(ready.reduce((sum, row) => sum + BigInt(row.penaltyMinor), 0n).toString()) })}
              </Button>
            ) : null}
            <Card className="p-0">
              <ul className="divide-y divide-border" data-testid="penalty-to-add">
                {data.toAdd.map((row) => (
                  <li key={`${row.memberId}:${row.roundId}`} className="flex items-start justify-between gap-3 px-4 py-3" data-testid="penalty-late">
                    <Link href={`/me/groups/${id}/members/${row.memberId}`} className="min-w-0 hover:underline">
                      <span className="block font-medium">
                        <span className="text-muted">{groups("members.number", { no: row.memberNo })}</span> {row.name}
                      </span>
                      <span className="block text-sm text-muted">{t("lateRound", { number: row.roundNumber, date: formatDay(row.dueOn, locale), unpaid: money(row.unpaidMinor) })}</span>
                      {row.waiting ? <span className="block text-sm text-warning">{t("checkFirst")}</span> : null}
                    </Link>
                    <span className="shrink-0 text-right">
                      <span className="block font-medium tabular-nums">{money(row.penaltyMinor)}</span>
                      {canCharge && !row.waiting ? (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void add([row])}>
                          {t("add")}
                        </Button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          </>
        )
      ) : items.length === 0 ? (
        <EmptyState title={t(`empty.${tab}`)} description="" />
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="penalty-list">
            {items.map((item) => (
              <li key={item.id} className="space-y-2 px-4 py-3" data-testid="penalty">
                <div className="flex items-start justify-between gap-3">
                  <Link href={`/me/groups/${id}/members/${item.member.id}`} className="min-w-0 hover:underline">
                    <span className="block font-medium">
                      <span className="text-muted">{groups("members.number", { no: item.member.memberNo })}</span> {item.member.name}
                    </span>
                    <span className="block text-sm text-muted">{t("forRound", { number: item.round.number, date: formatDay(item.round.dueOn, locale) })}</span>
                  </Link>
                  <span className="shrink-0 text-right">
                    <span className="block font-medium tabular-nums">{money(item.status === "owed" ? item.dueMinor : item.amountMinor)}</span>
                    <Badge tone={item.status === "paid" ? "success" : item.status === "owed" ? "warning" : "neutral"}>{t(`statuses.${item.status}`)}</Badge>
                  </span>
                </div>
                <p className="text-xs text-muted">
                  {[
                    item.addedBy ? t("addedBy", { name: item.addedBy }) : null,
                    BigInt(item.paidMinor) > 0n && item.status !== "paid" ? t("partPaid", { amount: money(item.paidMinor) }) : null,
                    item.waiver?.reason ? t("waiverReason", { reason: item.waiver.reason }) : null,
                    item.waiver?.status === "waived" && item.waiver.decidedBy ? t("waivedBy", { name: item.waiver.decidedBy }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {canCharge && item.status === "owed" ? (
                  item.waiver?.status === "requested" ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {item.waiver.byMe ? (
                        <p className="text-xs text-muted">{t("waiveWaiting")}</p>
                      ) : (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(item, "waive")}>
                          {t("waiveAgree", { name: item.waiver.requestedBy ?? "" })}
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(item, "decline")}>
                        {item.waiver.byMe ? t("takeBack") : t("decline")}
                      </Button>
                    </div>
                  ) : (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(item.id)}>
                      {t("waive")}
                    </Button>
                  )
                ) : null}
                {asking === item.id ? (
                  <form
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void act(item, "waive", { reason });
                    }}
                  >
                    <FormField id={`waive-${item.id}`} label={t("waiveWhy")}>
                      <Input id={`waive-${item.id}`} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={200} required minLength={2} />
                    </FormField>
                    <Button type="submit" size="sm" disabled={busy}>
                      {t("waiveConfirm")}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(null)}>
                      {t("cancel")}
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="text-sm text-muted">{t("lead")}</p>
    </>
  );
}

export default function PenaltiesPage() {
  return (
    <Suspense>
      <Penalties />
    </Suspense>
  );
}
