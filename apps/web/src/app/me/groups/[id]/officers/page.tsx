"use client";

import { invitableRoles } from "@bizora/contracts";
import { Badge, Button, buttonVariants, Card, FormField, PageHeader, Select, Skeleton } from "@bizora/ui";
import { Copy } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatDay } from "@/i18n/format";
import { api } from "../../../../../lib/api";
import { GroupOffline, useGroup } from "../../group-data";

type Officer = { id: string; userId: string; role: string; joinedAt: string; displayName: string | null; you: boolean };
type OpenInvite = { id: string; role: string; email: string | null; expiresAt: string };
type Officers = { members: Officer[]; invites: OpenInvite[]; ready: boolean };

const ROLES = invitableRoles("group");

/**
 * A group's officers (ADR-132): who runs the group with which role, and invite links. The owner invites, changes a
 * role or removes someone. A group needs a treasurer or chairman besides the owner before it records money.
 */
function OfficersScreen() {
  const { id } = useParams<{ id: string }>();
  const first = useSearchParams().get("first") === "1";
  const t = useTranslations("me.groups");
  const locale = useFormatLocale();
  const router = useRouter();
  const { view, reload } = useGroup(id);
  const [data, setData] = useState<Officers | null>(null);
  const [role, setRole] = useState<string>("treasurer");
  const [link, setLink] = useState<{ url: string; role: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [listOffline, setListOffline] = useState(false);
  const load = useCallback(async () => {
    const response = await api(`/api/v1/groups/${id}/officers`).catch(() => null);
    setListOffline(!response || response.status >= 500);
    if (response?.ok) setData((await response.json()).data as Officers);
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  if (view === null) return <Skeleton className="h-60 w-full" />;
  if (view === "offline") return <GroupOffline onRetry={() => void reload()} />;
  if (view === "missing") {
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
  const manage = group.permissions.includes("space.members.manage");

  async function call(key: string, path: string, init: RequestInit) {
    setPending(key);
    setError(null);
    const response = await api(path, init).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setPending(null);
    if (!response?.ok) {
      setError(payload?.error?.message ?? t("officers.failed"));
      return null;
    }
    return payload.data;
  }

  async function invite() {
    setCopied(false);
    const made = await call("invite", `/api/v1/groups/${id}/officers/invites`, { method: "POST", body: JSON.stringify({ role }) });
    if (!made) return;
    setLink({ url: `${window.location.origin}/join?token=${encodeURIComponent(made.token)}`, role: made.role });
    void load();
  }

  const whatsApp = (url: string, inviteRole: string) => `https://wa.me/?text=${encodeURIComponent(`${t("officers.message", { group: group.name, role: t(`roles.${inviteRole}`) })} ${url}`)}`;

  return (
    <>
      <Link href={`/me/groups/${id}`} className="text-sm text-primary underline-offset-2 hover:underline">
        {t("members.back", { name: group.name })}
      </Link>
      <PageHeader title={t("officers.title")} description={group.name} />

      {data && !data.ready ? (
        <Card className="space-y-1 border-warning bg-warning-bg" data-testid="officers-not-ready">
          <p className="font-medium">{first ? t("officers.firstTitle") : t("needsOfficerTitle")}</p>
          <p className="text-sm">{t("needsOfficerLead")}</p>
        </Card>
      ) : null}

      {listOffline ? (
        <GroupOffline onRetry={() => void load()} />
      ) : data === null ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="officer-list">
            {data.members.map((officer) => (
              <li key={officer.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0">
                  <span className="block font-medium">
                    {officer.displayName ?? t("officers.noName")}
                    {officer.you ? <span className="text-muted"> {t("officers.you")}</span> : null}
                  </span>
                  <span className="block text-sm text-muted">{t("officers.since", { date: formatDay(officer.joinedAt.slice(0, 10), locale) })}</span>
                </span>
                {manage && officer.role !== "owner" ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor={`role-${officer.id}`}>
                      {t("officers.roleFor", { name: officer.displayName ?? "" })}
                    </label>
                    <Select
                      id={`role-${officer.id}`}
                      className="w-auto"
                      value={officer.role}
                      disabled={pending !== null}
                      onChange={(event) => void call(`role-${officer.id}`, `/api/v1/groups/${id}/officers/${officer.id}`, { method: "PATCH", body: JSON.stringify({ role: event.target.value }) }).then((done) => done && load())}
                    >
                      {ROLES.map((value) => (
                        <option key={value} value={value}>
                          {t(`roles.${value}`)}
                        </option>
                      ))}
                    </Select>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={pending !== null}
                      onClick={() => {
                        if (window.confirm(t("officers.removeConfirm", { name: officer.displayName ?? "" }))) {
                          void call(`remove-${officer.id}`, `/api/v1/spaces/${id}/members/${officer.id}/remove`, { method: "POST", body: "{}" }).then((done) => done && load());
                        }
                      }}
                    >
                      {t("officers.remove")}
                    </Button>
                  </span>
                ) : officer.you && officer.role !== "owner" ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge>{t(`roles.${officer.role}`)}</Badge>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={pending !== null}
                      onClick={() => {
                        if (window.confirm(t("officers.leaveConfirm", { group: group.name }))) {
                          void call("leave", `/api/v1/spaces/${id}/leave`, { method: "POST", body: "{}" }).then((done) => done && router.push("/me/groups"));
                        }
                      }}
                    >
                      {t("officers.leave")}
                    </Button>
                  </span>
                ) : (
                  <Badge>{t(`roles.${officer.role}`)}</Badge>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}

      {manage ? (
        <section className="space-y-2" aria-labelledby="invite-officer">
          <h2 id="invite-officer" className="text-lg font-semibold">
            {t("officers.inviteTitle")}
          </h2>
          <Card className="space-y-4">
            <p className="text-sm text-muted">{t("officers.inviteLead")}</p>
            <FormField id="invite-role" label={t("officers.role")} hint={t(`officers.roleLeads.${role}`)}>
              <Select id="invite-role" value={role} onChange={(event) => setRole(event.target.value)}>
                {ROLES.map((value) => (
                  <option key={value} value={value}>
                    {t(`roles.${value}`)}
                  </option>
                ))}
              </Select>
            </FormField>
            <Button disabled={pending !== null} onClick={() => void invite()}>
              {pending === "invite" ? t("officers.making") : t("officers.makeLink")}
            </Button>
            {link ? (
              <div className="space-y-2 rounded-control border border-border p-3" data-testid="officer-link">
                <p className="text-sm">{t("officers.linkLead", { role: t(`roles.${link.role}`) })}</p>
                <p className="break-all font-mono text-sm">{link.url}</p>
                <div className="flex flex-wrap gap-2">
                  <a href={whatsApp(link.url, link.role)} target="_blank" rel="noreferrer" className={buttonVariants()}>
                    {t("officers.whatsApp")}
                  </a>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void navigator.clipboard
                        ?.writeText(link.url)
                        .then(() => setCopied(true))
                        .catch(() => undefined)
                    }
                  >
                    <Copy className="h-4 w-4" aria-hidden="true" /> {copied ? t("officers.copied") : t("officers.copy")}
                  </Button>
                </div>
              </div>
            ) : null}
          </Card>
        </section>
      ) : null}

      {manage && data && data.invites.length > 0 ? (
        <section className="space-y-2" aria-labelledby="open-invites">
          <h2 id="open-invites" className="text-lg font-semibold">
            {t("officers.openTitle")}
          </h2>
          <Card className="p-0">
            <ul className="divide-y divide-border" data-testid="open-invites">
              {data.invites.map((open) => (
                <li key={open.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <span>
                    <span className="block font-medium">{t(`roles.${open.role}`)}</span>
                    <span className="block text-sm text-muted">{t("officers.until", { date: formatDay(open.expiresAt.slice(0, 10), locale) })}</span>
                  </span>
                  <Button variant="ghost" size="sm" disabled={pending !== null} onClick={() => void call(`revoke-${open.id}`, `/api/v1/spaces/${id}/invites/${open.id}/revoke`, { method: "POST", body: "{}" }).then((done) => done && load())}>
                    {t("officers.cancelInvite")}
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}
    </>
  );
}

export default function GroupOfficersPage() {
  return (
    <Suspense>
      <OfficersScreen />
    </Suspense>
  );
}
