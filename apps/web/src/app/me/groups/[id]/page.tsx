"use client";

import { handoverFromFor } from "@bizora/contracts";
import { Badge, buttonVariants, Card, PageHeader, Skeleton } from "@bizora/ui";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency, formatDay } from "@/i18n/format";
import { FiveNumbers } from "../five-numbers";
import { type Group, GroupOffline, type RuleVersion, useGroup, useRuleSentences } from "../group-data";

/**
 * A group's page (ADR-131): its profile, the rules that apply today in plain sentences, any change still to come, and
 * every version before. Officers see it; the owner changes the rules, the owner and secretary the details.
 */
export default function GroupPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations("me.groups");
  const locale = useFormatLocale();
  const { view, reload } = useGroup(id);
  const { sentences, day } = useRuleSentences(view && typeof view === "object" ? view.group.currency : "NGN");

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
  const { group, rules, upcoming, versions } = view;
  const can = (permission: string) => group.permissions.includes(permission);
  // Penalties (ADR-137): shown when the rules have one, or any was added under earlier rules.
  const penalties = group.rounds.numbers.penalties;
  const penaltiesShown = BigInt(rules?.rules.penalty?.amountMinor ?? "0") > 0n || penalties.owed > 0 || penalties.toAdd > 0;
  const facts = [
    [t("form.area"), [group.area, group.state].filter(Boolean).join(", ")],
    [t("form.contactName"), [group.contactName, group.contactPhone].filter(Boolean).join(" · ")],
    [t("form.registrationNo"), group.registrationNo],
  ].filter(([, value]) => value) as [string, string][];
  const Rules = ({ version }: { version: RuleVersion }) => (
    <ul className="list-disc space-y-1 pl-5 text-sm">
      {sentences(group.kind, version.rules).map((line) => (
        <li key={line}>{line}</li>
      ))}
      {version.rules.otherRules ? <li className="whitespace-pre-line">{t("rules.other", { text: version.rules.otherRules })}</li> : null}
    </ul>
  );

  return (
    <>
      <Link href="/me/groups" className="text-sm text-primary underline-offset-2 hover:underline">
        {t("back")}
      </Link>
      <PageHeader
        title={group.name}
        description={`${t(`labels.${group.label}`)} · ${t(`kinds.${group.kind}`)}`}
        actions={
          <>
            {can("coop.rules.manage") ? (
              <Link href={`/me/groups/${id}/rules`} className={buttonVariants()}>
                {t("changeRules")}
              </Link>
            ) : null}
            {can("coop.profile.manage") ? (
              <Link href={`/me/groups/${id}/settings`} className={buttonVariants({ variant: "outline" })}>
                {t("changeDetails")}
              </Link>
            ) : null}
          </>
        }
      />
      <p className="text-sm">
        <Badge>{t(`roles.${group.role}`)}</Badge>
      </p>
      {!group.officersReady ? (
        <Card className="space-y-2 border-warning bg-warning-bg" data-testid="group-needs-officer">
          <p className="font-medium">{t("needsOfficerTitle")}</p>
          <p className="text-sm">{t("needsOfficerLead")}</p>
          {can("space.members.manage") ? (
            <Link href={`/me/groups/${id}/officers`} className={buttonVariants({ size: "sm" })}>
              {t("inviteOfficer")}
            </Link>
          ) : null}
        </Card>
      ) : null}
      {can("coop.collect") || can("coop.verify") ? (
        <div className="flex flex-wrap gap-2">
          {can("coop.collect") ? (
            <Link href={`/me/groups/${id}/collections/new`} className={buttonVariants()} data-testid="record-contribution">
              {t("collections.record")}
            </Link>
          ) : null}
          {can("coop.verify") ? (
            <Link href={`/me/groups/${id}/collections?status=reported`} className={buttonVariants({ variant: "secondary" })} data-testid="to-check">
              {BigInt(group.rounds.numbers.reportedMinor) > 0n
                ? t("collections.toCheckAmount", { amount: formatCurrency(BigInt(group.rounds.numbers.reportedMinor), group.currency, locale) })
                : t("collections.toCheck")}
            </Link>
          ) : null}
          {can("coop.collect") && handoverFromFor(group.role) ? (
            <Link href={`/me/groups/${id}/handovers/new`} className={buttonVariants({ variant: "outline" })} data-testid="hand-over">
              {t("handovers.record")}
            </Link>
          ) : null}
          {can("coop.verify") && group.rounds.numbers.handovers.waiting > 0 ? (
            <Link href={`/me/groups/${id}/handovers?status=reported`} className={buttonVariants({ variant: "secondary" })} data-testid="handovers-to-confirm">
              {t("handovers.toConfirmAmount", { amount: formatCurrency(BigInt(group.rounds.numbers.handovers.waitingMinor), group.currency, locale) })}
            </Link>
          ) : null}
        </div>
      ) : null}
      {can("coop.members.read") ? (
        <Card className="space-y-2">
          <p className="font-medium">{t("numbers.title")}</p>
          <FiveNumbers numbers={group.rounds.numbers} currency={group.currency} testId="group-numbers" />
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <Link href={`/me/groups/${id}/collections`} className="text-sm text-primary underline-offset-2 hover:underline">
              {t("collections.all")}
            </Link>
            <Link href={`/me/groups/${id}/handovers`} className="text-sm text-primary underline-offset-2 hover:underline" data-testid="group-handovers">
              {t("handovers.all")}
            </Link>
            {penaltiesShown ? (
              <Link href={`/me/groups/${id}/penalties`} className="text-sm text-primary underline-offset-2 hover:underline" data-testid="group-penalties">
                {penalties.owed || penalties.toAdd
                  ? t("penalties.summary", { amount: formatCurrency(BigInt(penalties.owedMinor), group.currency, locale), toAdd: penalties.toAdd })
                  : t("penalties.title")}
              </Link>
            ) : null}
          </div>
        </Card>
      ) : null}
      {can("coop.members.read") ? <RoundsCard id={id} group={group} /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {can("coop.members.read") ? (
          <Link href={`/me/groups/${id}/members`} className="block rounded-card border border-border bg-card p-4 hover:bg-secondary" data-testid="group-members-link">
            <span className="block font-medium">{t("members.title")}</span>
            <span className="block text-sm text-muted">{t("membersSummary", { active: group.members.active, onHold: group.members.on_hold })}</span>
          </Link>
        ) : null}
        <Link href={`/me/groups/${id}/officers`} className="block rounded-card border border-border bg-card p-4 hover:bg-secondary">
          <span className="block font-medium">{t("officers.title")}</span>
          <span className="block text-sm text-muted">{t("officersSummary")}</span>
        </Link>
      </div>
      {group.description || facts.length > 0 ? (
        <Card className="space-y-2">
          {group.description ? <p className="whitespace-pre-line">{group.description}</p> : null}
          {facts.length > 0 ? (
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              {facts.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-muted">{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </Card>
      ) : null}

      {rules ? (
        <section className="space-y-2" aria-labelledby="group-rules">
          <h2 id="group-rules" className="text-lg font-semibold">
            {t("rulesNow")}
          </h2>
          <Card className="space-y-2" data-testid="group-rules-now">
            <p className="text-sm text-muted">{t("versionFrom", { version: rules.version, date: day(rules.effectiveFrom) })}</p>
            <Rules version={rules} />
          </Card>
        </section>
      ) : null}

      {upcoming.length > 0 ? (
        <section className="space-y-2" aria-labelledby="group-upcoming">
          <h2 id="group-upcoming" className="text-lg font-semibold">
            {t("rulesComing")}
          </h2>
          {upcoming.map((version) => (
            <Card key={version.id} className="space-y-2" data-testid="group-rules-upcoming">
              <p className="text-sm text-muted">{t("versionFrom", { version: version.version, date: day(version.effectiveFrom) })}</p>
              <Rules version={version} />
            </Card>
          ))}
        </section>
      ) : null}

      {versions.length > 1 ? (
        <details className="rounded-card border border-border bg-card">
          <summary className="cursor-pointer p-4 font-medium">{t("history", { count: versions.length })}</summary>
          <ul className="divide-y divide-border">
            {versions.map((version) => (
              <li key={version.id} className="space-y-2 p-4">
                <p className="text-sm text-muted">{t("versionBy", { version: version.version, date: day(version.effectiveFrom), name: version.createdBy })}</p>
                <Rules version={version} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}

    </>
  );
}

/** The rounds in short (ADR-134): the next round, and arrears if any, with a way to the rounds. */
function RoundsCard({ id, group }: { id: string; group: Group }) {
  const t = useTranslations("me.groups");
  const locale = useFormatLocale();
  const { next, last, arrears } = group.rounds;
  const owed = BigInt(arrears.outstandingMinor) > 0n;
  return (
    <Link href={`/me/groups/${id}/rounds`} className="block space-y-1 rounded-card border border-border bg-card p-4 hover:bg-secondary" data-testid="group-rounds">
      <span className="block font-medium">{t("rounds.title")}</span>
      {next ? <span className="block text-sm">{t("rounds.next", { number: next.number, date: formatDay(next.dueOn, locale) })}</span> : last ? <span className="block text-sm">{t("rounds.noneComing")}</span> : null}
      {owed ? (
        <span className="block text-sm text-warning">{t("rounds.arrearsShort", { amount: formatCurrency(BigInt(arrears.outstandingMinor), group.currency, locale), count: arrears.members })}</span>
      ) : last ? (
        <span className="block text-sm text-muted">{t("rounds.noArrears")}</span>
      ) : null}
    </Link>
  );
}
