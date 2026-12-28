"use client";

import { amountText, COOP_IMPORT_MAX_LINES, type CoopMemberStatus, type PastedMember, type PastedProblem } from "@bizora/contracts";
import { Badge, Button, buttonVariants, Card, EmptyState, FormField, Input, PageHeader, SafeForm, Skeleton, SubmitButton, Textarea } from "@bizora/ui";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatPhone } from "@/i18n/format";
import { api } from "../../../../../lib/api";
import { defaultJoinDay, GroupOffline, type Group, type MembersView, useGroup } from "../../group-data";
import { readMemberAmount, statusTone } from "./member-fields";

type Filter = CoopMemberStatus | "all";
const FILTERS: Filter[] = ["active", "on_hold", "left", "all"];

/**
 * A group's members (ADR-132): the register with each member's number, how many there are against the group's plan,
 * search by name, phone or number, and for the owner and secretary adding one member or pasting a whole list.
 */
export default function GroupMembersPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations("me.groups");
  const { view, reload: reloadGroup } = useGroup(id);
  const [members, setMembers] = useState<MembersView | null>(null);
  const [filter, setFilter] = useState<Filter>("active");
  const [query, setQuery] = useState("");

  const [listOffline, setListOffline] = useState(false);
  const asked = useRef(0);
  const load = useCallback(async () => {
    // Only the latest search is shown: an earlier, slower answer never replaces it.
    const ask = ++asked.current;
    const params = new URLSearchParams();
    if (filter !== "all") params.set("status", filter);
    if (query.trim()) params.set("q", query.trim());
    const response = await api(`/api/v1/groups/${id}/members?${params}`).catch(() => null);
    if (ask !== asked.current) return;
    setListOffline(!response || response.status >= 500);
    if (response?.ok) setMembers((await response.json()).data as MembersView);
  }, [id, filter, query]);
  useEffect(() => {
    // A short pause while typing a search, so each letter isn't a request.
    const wait = setTimeout(() => void load(), query ? 250 : 0);
    return () => clearTimeout(wait);
  }, [load, query]);

  if (view === null) return <Skeleton className="h-60 w-full" />;
  if (view === "offline") return <GroupOffline onRetry={() => void reloadGroup()} />;
  if (view === "missing" || !view.group.permissions.includes("coop.members.read")) {
    return (
      <Card className="space-y-3">
        <p>{t("missing")}</p>
        <Link href="/me/groups" className={buttonVariants({ variant: "secondary" })}>
          {t("back")}
        </Link>
      </Card>
    );
  }
  const { group } = view;
  const manage = group.permissions.includes("coop.members.manage");
  const changed = () => {
    void load();
    void reloadGroup();
  };

  return (
    <>
      <Link href={`/me/groups/${id}`} className="text-sm text-primary underline-offset-2 hover:underline">
        {t("members.back", { name: group.name })}
      </Link>
      <PageHeader title={t("members.title")} description={group.name} />
      {members ? <PlanLine members={members} /> : null}

      <section className="space-y-3" aria-labelledby="member-list">
        <h2 id="member-list" className="sr-only">
          {t("members.title")}
        </h2>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("members.filterLabel")}>
          {FILTERS.map((value) => (
            <Button key={value} variant={filter === value ? "primary" : "outline"} size="sm" aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {value === "all" ? t("members.all") : t(`members.statuses.${value}`)}
              {members && value !== "all" ? ` (${members.counts[value]})` : ""}
            </Button>
          ))}
        </div>
        <FormField id="member-search" label={t("members.search")}>
          <Input id="member-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("members.searchHint")} autoComplete="off" />
        </FormField>
        {listOffline ? (
          <GroupOffline onRetry={() => void load()} />
        ) : members === null ? (
          <Skeleton className="h-40 w-full" />
        ) : members.items.length === 0 ? (
          <EmptyState title={query ? t("members.noMatch") : t("members.emptyTitle")} description={!query && manage ? t("members.emptyLead") : ""} />
        ) : (
          <Card className="p-0">
            <ul className="divide-y divide-border" data-testid="member-list">
              {members.items.map((member) => (
                <li key={member.id}>
                  <Link href={`/me/groups/${id}/members/${member.id}`} className="flex min-h-11 items-center justify-between gap-3 px-4 py-3 hover:bg-secondary">
                    <span className="min-w-0">
                      <span className="block font-medium">
                        <span className="text-muted">{t("members.number", { no: member.memberNo })}</span> {member.name}
                      </span>
                      <span className="block text-sm text-muted">
                        {[member.phone ? formatPhone(member.phone) : null, member.contributionMinor ? t("members.ownAmountShort", { amount: amountText(BigInt(member.contributionMinor), group.currency) }) : null].filter(Boolean).join(" · ") || t("members.noPhone")}
                      </span>
                    </span>
                    {member.status !== "active" ? <Badge tone={statusTone[member.status]}>{t(`members.statuses.${member.status}`)}</Badge> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>

      {manage ? (
        <>
          <AddMember group={group} today={view.today} onAdded={changed} />
          <PasteList group={group} today={view.today} onAdded={changed} />
        </>
      ) : null}
    </>
  );
}

/** How many members there are against the plan band the group is on. */
function PlanLine({ members }: { members: MembersView }) {
  const t = useTranslations("me.groups.members");
  const staying = members.counts.active + members.counts.on_hold;
  if (!members.plan) return <p className="text-sm text-muted">{t("count", { count: staying })}</p>;
  return (
    <p className="text-sm text-muted" data-testid="member-plan">
      {t("plan", { count: staying, limit: members.plan.members })}
      {members.largest && staying >= members.largest ? ` ${t("full", { limit: members.largest })}` : ""}
    </p>
  );
}

function AddMember({ group, today, onAdded }: { group: Group; today: string; onAdded: () => void }) {
  const t = useTranslations("me.groups.members");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  // Made once per member being typed, so pressing Add twice on a slow network adds them once.
  const [memberId, setMemberId] = useState(() => crypto.randomUUID());
  const moneyTerms = group.permissions.includes("coop.rules.manage");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const own = moneyTerms ? readMemberAmount(form, group.currency) : null;
    if (own === false) {
      setError(t("badAmount"));
      return;
    }
    const position = String(form.get("payoutPosition") ?? "").trim();
    setPending(true);
    setError(null);
    setAdded(null);
    const response = await api(`/api/v1/groups/${group.id}/members`, {
      method: "POST",
      body: JSON.stringify({
        id: memberId,
        name: form.get("name"),
        phone: String(form.get("phone") ?? "").trim() || null,
        joinedOn: form.get("joinedOn") || undefined,
        ...(moneyTerms ? { contributionMinor: own, payoutPosition: position ? Number(position) : null } : {}),
      }),
    }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setPending(false);
    if (!response?.ok) {
      setError(payload?.error?.message ?? t("addFailed"));
      return;
    }
    setAdded(t("added", { name: payload.data.member.name, no: payload.data.member.memberNo }));
    setMemberId(crypto.randomUUID());
    formElement.reset();
    onAdded();
  }

  return (
    <section className="space-y-2" aria-labelledby="add-member">
      <h2 id="add-member" className="text-lg font-semibold">
        {t("addTitle")}
      </h2>
      <Card>
        <SafeForm className="space-y-4" pending={pending} onSubmit={onSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="member-name" label={t("name")}>
              <Input id="member-name" name="name" maxLength={120} required autoComplete="off" />
            </FormField>
            <FormField id="member-phone" label={t("phone")} hint={t("phoneHint")}>
              <Input id="member-phone" name="phone" type="tel" inputMode="tel" maxLength={32} autoComplete="off" />
            </FormField>
            <FormField id="member-joined" label={t("joinedOn")} hint={t("joinedOnHint")}>
              <Input id="member-joined" name="joinedOn" type="date" defaultValue={defaultJoinDay(group, today)} max={today} />
            </FormField>
            {moneyTerms && group.kind === "rotating" ? (
              <FormField id="member-position" label={t("payoutPosition")} hint={t("payoutPositionHint")}>
                <Input id="member-position" name="payoutPosition" type="number" min={1} max={1000} inputMode="numeric" />
              </FormField>
            ) : null}
            {moneyTerms ? (
              <FormField id="member-amount" label={t("ownAmount", { currency: group.currency })} hint={t("ownAmountHint")}>
                <Input id="member-amount" name="contribution" inputMode="decimal" autoComplete="off" />
              </FormField>
            ) : null}
          </div>
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          {added ? (
            <p className="text-sm text-success" role="status">
              {added}
            </p>
          ) : null}
          <SubmitButton pending={pending} pendingLabel={t("adding")}>
            {t("add")}
          </SubmitButton>
        </SafeForm>
      </Card>
    </section>
  );
}

/** Paste a list from WhatsApp or a note: see what Bukzora read first, then add the lines that are right. */
function PasteList({ group, today, onAdded }: { group: Group; today: string; onAdded: () => void }) {
  const t = useTranslations("me.groups.members");
  const [text, setText] = useState("");
  const [joinedOn, setJoinedOn] = useState(() => defaultJoinDay(group, today));
  const [preview, setPreview] = useState<{ members: PastedMember[]; problems: PastedProblem[] } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function send(dryRun: boolean) {
    setPending(true);
    setError(null);
    setDone(null);
    const response = await api(`/api/v1/groups/${group.id}/members/import`, { method: "POST", body: JSON.stringify({ text, dryRun, ...(joinedOn ? { joinedOn } : {}) }) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setPending(false);
    if (!response?.ok) {
      setError(payload?.error?.message ?? t("pasteFailed"));
      return;
    }
    if (dryRun) {
      setPreview({ members: payload.data.members, problems: payload.data.problems });
      return;
    }
    setDone(t("pasteAdded", { count: payload.data.added.length }));
    // Lines left out (already in the group, repeated, or a bad phone) stay on screen.
    setPreview(payload.data.problems.length > 0 ? { members: [], problems: payload.data.problems } : null);
    setText("");
    onAdded();
  }

  return (
    <section className="space-y-2" aria-labelledby="paste-members">
      <h2 id="paste-members" className="text-lg font-semibold">
        {t("pasteTitle")}
      </h2>
      <Card className="space-y-4">
        <p className="text-sm text-muted">{t("pasteLead", { max: COOP_IMPORT_MAX_LINES })}</p>
        <FormField id="member-paste" label={t("pasteLabel")}>
          <Textarea
            id="member-paste"
            rows={8}
            value={text}
            maxLength={40_000}
            onChange={(event) => {
              setText(event.target.value);
              setPreview(null);
            }}
            placeholder={t("pastePlaceholder")}
          />
        </FormField>
        <FormField id="paste-joined" label={t("pasteJoinedOn")} hint={t("pasteJoinedOnHint")}>
          <Input id="paste-joined" type="date" value={joinedOn} max={today} onChange={(event) => setJoinedOn(event.target.value)} className="max-w-xs" />
        </FormField>
        {preview ? (
          <div className="space-y-3" data-testid="paste-preview">
            {preview.members.length > 0 || !done ? <p className="font-medium">{t("pasteRead", { count: preview.members.length })}</p> : null}
            {preview.members.length > 0 ? (
              <ol className="max-h-64 list-decimal space-y-1 overflow-y-auto pl-6 text-sm">
                {preview.members.map((member) => (
                  <li key={member.line}>
                    {member.name}
                    <span className="text-muted"> · {member.phone ? formatPhone(member.phone) : t("noPhone")}</span>
                  </li>
                ))}
              </ol>
            ) : null}
            {preview.problems.length > 0 ? (
              <div className="space-y-1 rounded-control border border-warning bg-warning-bg p-3 text-sm" data-testid="paste-problems">
                <p className="font-medium">{t("pasteProblems", { count: preview.problems.length })}</p>
                <ul className="space-y-1">
                  {preview.problems.map((problem) => (
                    <li key={problem.line}>
                      {t("pasteLine", { line: problem.line })} {t(`problems.${problem.problem}`)} <span className="text-muted">“{problem.text}”</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {done ? (
          <p className="text-sm text-success" role="status">
            {done}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {preview && preview.members.length > 0 ? (
            <Button disabled={pending} onClick={() => void send(false)}>
              {pending ? t("adding") : t("pasteAdd", { count: preview.members.length })}
            </Button>
          ) : (
            <Button variant="secondary" disabled={pending || !text.trim()} onClick={() => void send(true)}>
              {pending ? t("pasteReading") : t("pasteCheck")}
            </Button>
          )}
        </div>
      </Card>
    </section>
  );
}
