"use client";

import { Badge, Button, buttonVariants, Card, EmptyState, FormField, Input, PageHeader, Skeleton } from "@bizora/ui";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency, formatDay } from "@/i18n/format";
import { api } from "../../../../../lib/api";
import { useMe } from "../../../me-context";
import { useWaiting } from "../../../waiting";
import { GroupOffline, useGroup } from "../../group-data";

type Holding = { ledgerMinor: string; toCheckMinor: string; comingMinor: string; goingMinor: string; holdingMinor: string };
type CollectorHolding = Holding & { officerId: string; name: string | null; stillCollector: boolean };
type Handover = {
  id: string;
  from: "collector" | "treasurer";
  collector: { officerId: string; name: string | null } | null;
  to: "treasurer" | "bank";
  amountMinor: string;
  handedOn: string;
  reference: string | null;
  reportedBy: string | null;
  mine: boolean;
  status: "reported" | "confirmed" | "rejected" | "reversed";
  checkedBy: string | null;
  rejectReason: string | null;
  reversal: { requestedBy: string | null; reason: string | null; byMe: boolean } | null;
  evidenceId: string | null;
};
type ListView = {
  items: Handover[];
  counts: { reported: number; confirmed: number; rejected: number; reversed: number; reportedMinor: string };
  holdings: { collectors: CollectorHolding[]; treasurer: Holding | null; bank: Holding | null };
  mine: { from: "collector" | "treasurer"; holdingMinor: string } | null;
};
const TABS = ["reported", "confirmed", "rejected", "reversed", "mine"] as const;
type Tab = (typeof TABS)[number];

/**
 * A group's hand-overs (ADR-141): who holds the money by the records, then the hand-overs to confirm, confirmed,
 * rejected, undone, and the ones I recorded. Someone with verify permission confirms each against the cash counted or
 * the bank app, never one they recorded themselves. A collector sees only their own.
 */
function Handovers() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const t = useTranslations("me.groups.handovers");
  const groups = useTranslations("me.groups");
  const locale = useFormatLocale();
  const me = useMe();
  const { view, reload } = useGroup(id);
  const waitingHere = useWaiting(me.user.id, id);
  const tab: Tab = search.get("mine") === "1" ? "mine" : (TABS as readonly string[]).includes(search.get("status") ?? "") ? (search.get("status") as Tab) : "reported";
  const [data, setData] = useState<ListView | "offline" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ id: string; action: "reject" | "reverse" } | null>(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams(tab === "mine" ? { mine: "1" } : { status: tab });
    const response = await api(`/api/v1/groups/${id}/handovers?${params}`).catch(() => null);
    setData(!response || response.status >= 500 ? "offline" : response.ok ? ((await response.json()).data as ListView) : null);
  }, [id, tab]);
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
  const canConfirm = group.permissions.includes("coop.verify");
  const money = (minor: string) => formatCurrency(BigInt(minor), group.currency, locale);
  const pendingHere = (waitingHere ?? []).filter((item) => item.target === "handover");
  const fromName = (item: Handover) => (item.from === "collector" ? (item.collector?.name ?? "") : t("treasurer"));
  const fromInSentence = (item: Handover) => (item.from === "collector" ? (item.collector?.name ?? "") : t("treasurerCash"));

  async function act(item: Handover, action: "confirm" | "reject" | "reverse", body: object = {}) {
    setBusy(item.id);
    setMessage(null);
    const response = await api(`/api/v1/groups/${id}/handovers/${item.id}/${action}`, { method: "POST", body: JSON.stringify(body) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setBusy(null);
    if (!response?.ok) return setMessage({ text: payload?.error?.message ?? t("actionFailed"), error: true });
    const values = { amount: money(item.amountMinor), from: fromInSentence(item) };
    setAsking(null);
    setReason("");
    setMessage({
      text: action === "confirm" ? t("confirmedNow", values) : action === "reject" ? t("rejectedNow", values) : payload.data.state === "requested" ? t("reverseAsked") : t("reversedNow", values),
      error: false,
    });
    void load();
  }

  const go = (next: Tab) => router.replace(`/me/groups/${id}/handovers?${next === "mine" ? "mine=1" : `status=${next}`}`);

  return (
    <>
      <Link href={`/me/groups/${id}`} className="text-sm text-primary underline-offset-2 hover:underline">
        {groups("members.back", { name: group.name })}
      </Link>
      <PageHeader title={t("title")} description={t("lead")} />
      {data?.mine ? (
        <Link href={`/me/groups/${id}/handovers/new`} className={buttonVariants()} data-testid="record-handover">
          {t("record")}
        </Link>
      ) : null}
      {pendingHere.length > 0 ? (
        <Card className="space-y-1 border-warning bg-warning-bg" data-testid="handovers-waiting">
          <p className="font-medium">{t("waitingTitle", { count: pendingHere.length })}</p>
          <ul className="text-sm">
            {pendingHere.map((item) => (
              <li key={item.id}>
                {item.personName} · {money(item.payload.amountMinor)}
                {item.status === "rejected" ? ` · ${t("waitingRefused", { reason: item.error?.message ?? "" })}` : ""}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {data ? <Holdings data={data} money={money} /> : <Skeleton className="h-32 w-full" />}

      <div className="flex flex-wrap gap-2" role="group" aria-label={t("tabsLabel")}>
        {TABS.map((value) => (
          <Button key={value} size="sm" variant={tab === value ? "primary" : "outline"} aria-pressed={tab === value} onClick={() => go(value)}>
            {t(`tabs.${value}`)}
            {data && value !== "mine" ? ` (${data.counts[value]})` : ""}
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
      ) : data.items.length === 0 ? (
        <EmptyState title={t(`empty.${tab}`)} description="" />
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="handover-list">
            {data.items.map((item) => (
              <li key={item.id} className="space-y-2 px-4 py-3" data-testid="handover">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="block font-medium">{t("fromTo", { from: fromName(item), to: t(`toNames.${item.to}`) })}</span>
                    <span className="block text-sm text-muted">{[formatDay(item.handedOn, locale), item.reference].filter(Boolean).join(" · ")}</span>
                  </div>
                  <span className="shrink-0 text-right">
                    <span className="block font-medium tabular-nums">{money(item.amountMinor)}</span>
                    <Badge tone={item.status === "confirmed" ? "success" : item.status === "reported" ? "warning" : "neutral"}>{t(`statuses.${item.status}`)}</Badge>
                  </span>
                </div>
                <p className="text-xs text-muted">
                  {[
                    t("recordedBy", { name: item.mine ? t("you") : (item.reportedBy ?? "") }),
                    item.checkedBy ? t(item.status === "rejected" ? "rejectedBy" : "confirmedBy", { name: item.checkedBy }) : null,
                    item.rejectReason ? `“${item.rejectReason}”` : null,
                    item.reversal?.reason ? t("undoReason", { reason: item.reversal.reason }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {item.evidenceId ? (
                  <a href={`/api/v1/spaces/${id}/evidence/${item.evidenceId}`} target="_blank" rel="noreferrer" className="text-sm text-primary underline-offset-2 hover:underline">
                    {t("seeReceipt")}
                  </a>
                ) : null}

                {canConfirm && item.status === "reported" && !item.mine ? (
                  <div className="space-y-1">
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" disabled={busy !== null} onClick={() => void act(item, "confirm")}>
                        {t("confirm")}
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setAsking({ id: item.id, action: "reject" })}>
                        {t("reject")}
                      </Button>
                    </div>
                    <p className="text-xs text-muted">{t("confirmHint")}</p>
                  </div>
                ) : null}
                {item.status === "reported" && item.mine ? <p className="text-xs text-muted">{t("someoneElse")}</p> : null}
                {canConfirm && item.status === "confirmed" ? (
                  item.reversal ? (
                    item.reversal.byMe ? (
                      <p className="text-xs text-muted">{t("reverseWaiting")}</p>
                    ) : (
                      <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void act(item, "reverse")}>
                        {t("reverseAgree", { name: item.reversal.requestedBy ?? "" })}
                      </Button>
                    )
                  ) : (
                    <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setAsking({ id: item.id, action: "reverse" })}>
                      {t("reverse")}
                    </Button>
                  )
                ) : null}
                {asking?.id === item.id ? (
                  <form
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void act(item, asking.action, { reason });
                    }}
                  >
                    <FormField id={`reason-${item.id}`} label={asking.action === "reject" ? t("rejectWhy") : t("reverseWhy")}>
                      <Input id={`reason-${item.id}`} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={200} required minLength={2} />
                    </FormField>
                    <Button type="submit" size="sm" disabled={busy !== null}>
                      {asking.action === "reject" ? t("rejectConfirm") : t("reverseConfirm")}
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
      <p className="text-sm text-muted">{t("onlyConfirmed")}</p>
    </>
  );
}

/** Who holds the group's money by the records: each collector, the treasurer and the bank. */
function Holdings({ data, money }: { data: ListView; money: (minor: string) => string }) {
  const t = useTranslations("me.groups.handovers");
  const details = (line: Holding) =>
    [
      BigInt(line.toCheckMinor) ? t("toCheck", { amount: money(line.toCheckMinor) }) : null,
      BigInt(line.comingMinor) ? t("coming", { amount: money(line.comingMinor) }) : null,
      BigInt(line.goingMinor) ? t("going", { amount: money(line.goingMinor) }) : null,
    ].filter(Boolean);
  const rows: { key: string; name: string; note: string | null; line: Holding }[] = [
    ...data.holdings.collectors.map((item) => ({ key: item.officerId, name: item.name ?? "", note: item.stillCollector ? null : t("exCollector"), line: item })),
    ...(data.holdings.treasurer ? [{ key: "treasurer", name: t("treasurer"), note: null, line: data.holdings.treasurer }] : []),
    ...(data.holdings.bank ? [{ key: "bank", name: t("bank"), note: null, line: data.holdings.bank }] : []),
  ];
  return (
    <Card className="space-y-3" data-testid="holdings">
      <div>
        <p className="font-medium">{t("holdingsTitle")}</p>
        <p className="text-sm text-muted">{t("holdingsLead")}</p>
      </div>
      {data.holdings.collectors.length === 0 && data.holdings.treasurer ? <p className="text-sm text-muted">{t("noCollectors")}</p> : null}
      <ul className="divide-y divide-border">
        {rows.map((row) => {
          const more = details(row.line);
          return (
            <li key={row.key} className="flex items-start justify-between gap-3 py-2" data-testid="holding">
              <span className="min-w-0">
                <span className="block font-medium">{row.name}</span>
                {row.note ? <span className="block text-xs text-muted">{row.note}</span> : null}
                {more.length ? <span className="block text-xs text-muted">{[t("checked", { amount: money(row.line.ledgerMinor) }), ...more].join(" · ")}</span> : null}
              </span>
              <span className="shrink-0 text-right font-medium tabular-nums">{t("holdsNow", { amount: money(row.line.holdingMinor) })}</span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export default function HandoversPage() {
  return (
    <Suspense>
      <Handovers />
    </Suspense>
  );
}
