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

type Collection = {
  id: string;
  member: { id: string; memberNo: number; name: string };
  amountMinor: string;
  method: string;
  receivedOn: string;
  reference: string | null;
  heldBy: string;
  pays: "rounds" | "penalties";
  reportedBy: string | null;
  mine: boolean;
  status: "reported" | "verified" | "rejected" | "reversed";
  checkedBy: string | null;
  rejectReason: string | null;
  reversal: { requestedBy: string | null; reason: string | null; byMe: boolean } | null;
  evidenceId: string | null;
};
type ListView = { items: Collection[]; counts: { reported: number; verified: number; rejected: number; reversed: number; reportedMinor: string } };
const TABS = ["reported", "verified", "rejected", "reversed", "mine"] as const;
type Tab = (typeof TABS)[number];

/**
 * A group's contributions (ADR-136): to check, verified, rejected, undone, and the ones I recorded. Someone with verify
 * permission checks each against the cash counted or the bank app, never one they recorded themselves.
 */
function Collections() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const t = useTranslations("me.groups.collections");
  const groups = useTranslations("me.groups");
  const locale = useFormatLocale();
  const me = useMe();
  const { view, reload } = useGroup(id);
  const waitingHere = useWaiting(me.user.id, id);
  const memberId = search.get("memberId");
  const tab: Tab = search.get("mine") === "1" ? "mine" : ((TABS as readonly string[]).includes(search.get("status") ?? "") ? (search.get("status") as Tab) : memberId ? "verified" : "reported");
  const [data, setData] = useState<ListView | "offline" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ id: string; action: "reject" | "reverse" } | null>(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (tab === "mine") params.set("mine", "1");
    else params.set("status", tab);
    if (memberId) params.set("memberId", memberId);
    const response = await api(`/api/v1/groups/${id}/collections?${params}`).catch(() => null);
    setData(!response || response.status >= 500 ? "offline" : response.ok ? ((await response.json()).data as ListView) : null);
  }, [id, tab, memberId]);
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
  const canVerify = group.permissions.includes("coop.verify");
  const money = (minor: string) => formatCurrency(BigInt(minor), group.currency, locale);
  const pendingHere = (waitingHere ?? []).filter((item) => item.target === "group");

  async function act(collection: Collection, action: "verify" | "reject" | "reverse", body: object = {}) {
    setBusy(collection.id);
    setMessage(null);
    const response = await api(`/api/v1/groups/${id}/collections/${collection.id}/${action}`, { method: "POST", body: JSON.stringify(body) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setBusy(null);
    if (!response?.ok) return setMessage({ text: payload?.error?.message ?? t("actionFailed"), error: true });
    const name = collection.member.name;
    const amount = money(collection.amountMinor);
    setAsking(null);
    setReason("");
    setMessage({
      text:
        action === "verify"
          ? t("verifiedNow", { amount, name })
          : action === "reject"
            ? t("rejectedNow", { amount, name })
            : payload.data.state === "requested"
              ? t("reverseAsked")
              : t("reversedNow", { amount, name }),
      error: false,
    });
    void load();
  }

  const go = (next: Tab) => router.replace(`/me/groups/${id}/collections?${next === "mine" ? "mine=1" : `status=${next}`}${memberId ? `&memberId=${memberId}` : ""}`);

  return (
    <>
      <Link href={`/me/groups/${id}`} className="text-sm text-primary underline-offset-2 hover:underline">
        {groups("members.back", { name: group.name })}
      </Link>
      <PageHeader title={t("title")} description={group.name} />
      {group.permissions.includes("coop.collect") ? (
        <Link href={`/me/groups/${id}/collections/new`} className={buttonVariants()}>
          {t("record")}
        </Link>
      ) : null}
      {pendingHere.length > 0 ? (
        <Card className="space-y-1 border-warning bg-warning-bg" data-testid="collections-waiting">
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
          <ul className="divide-y divide-border" data-testid="collection-list">
            {data.items.map((item) => (
              <li key={item.id} className="space-y-2 px-4 py-3" data-testid="collection">
                <div className="flex items-start justify-between gap-3">
                  <Link href={`/me/groups/${id}/members/${item.member.id}`} className="min-w-0 hover:underline">
                    <span className="block font-medium">
                      <span className="text-muted">{groups("members.number", { no: item.member.memberNo })}</span> {item.member.name}
                    </span>
                    <span className="block text-sm text-muted">
                      {[t(`methods.${item.method}`), formatDay(item.receivedOn, locale), t(`holders.${item.heldBy}`), item.reference].filter(Boolean).join(" · ")}
                    </span>
                  </Link>
                  <span className="shrink-0 text-right">
                    <span className="block font-medium tabular-nums">{money(item.amountMinor)}</span>
                    <Badge tone={item.status === "verified" ? "success" : item.status === "reported" ? "warning" : "neutral"}>{t(`statuses.${item.status}`)}</Badge>
                    {item.pays === "penalties" ? <span className="block text-xs text-muted">{t("forPenalty")}</span> : null}
                  </span>
                </div>
                <p className="text-xs text-muted">
                  {[
                    t("recordedBy", { name: item.mine ? t("you") : (item.reportedBy ?? "") }),
                    item.checkedBy ? t(item.status === "rejected" ? "rejectedBy" : "verifiedBy", { name: item.checkedBy }) : null,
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

                {canVerify && item.status === "reported" && !item.mine ? (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={busy !== null} onClick={() => void act(item, "verify")}>
                      {t("verify")}
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setAsking({ id: item.id, action: "reject" })}>
                      {t("reject")}
                    </Button>
                  </div>
                ) : null}
                {canVerify && item.status === "reported" && item.mine ? <p className="text-xs text-muted">{t("someoneElse")}</p> : null}
                {canVerify && item.status === "verified" ? (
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
      <p className="text-sm text-muted">{t("onlyVerified")}</p>
    </>
  );
}

export default function CollectionsPage() {
  return (
    <Suspense>
      <Collections />
    </Suspense>
  );
}
