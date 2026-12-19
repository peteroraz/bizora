"use client";

import { Button, Card, Skeleton } from "@bizora/ui";
import { ArrowLeft, Printer } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useEffect, useState } from "react";
import { api } from "../../../../../../../lib/api";
import { BookMissing, useBook } from "../../../book-setup";
import { useRecordText } from "../../shared";
import { type LinkView, useAnswerText } from "../confirmation";

type Detail = LinkView & {
  snapshotSha256: string;
  answer: (NonNullable<LinkView["answer"]> & { matchesSnapshot: boolean }) | null;
  device: { ip: string | null; area: string | null; userAgent: string | null; language: string | null; timeZone: string | null; screen: string | null; seenBefore: boolean; gps?: unknown } | null;
};

/**
 * The printable acknowledgement (ADR-111, ADR-117): what the link showed, the recipient's answer, its evidence level,
 * and what was recorded with it, network address partly hidden. "Acknowledged by the recipient", never "verified".
 */
function Acknowledgement() {
  const t = useTranslations("me.confirm");
  const { id, entryId } = useParams<{ id: string; entryId: string }>();
  const linkId = useSearchParams().get("link");
  const { loaded } = useBook(id);
  const [detail, setDetail] = useState<Detail | null | "missing">(null);

  useEffect(() => {
    if (!linkId) {
      setDetail("missing");
      return;
    }
    void api(`/api/v1/spaces/${id}/confirmations/${linkId}`)
      .then(async (response) => setDetail(response.ok ? (await response.json()).data.confirmation : "missing"))
      .catch(() => setDetail("missing"));
  }, [id, linkId]);

  const currency = loaded && loaded !== "missing" ? loaded.book.currency : "NGN";
  const { money, when, day } = useRecordText(currency);
  const answerText = useAnswerText(currency);
  if (loaded === null || detail === null) return <Skeleton className="h-60 w-full" />;
  if (loaded === "missing" || detail === "missing" || !detail.answer) return <BookMissing />;
  const { snapshot, answer, device } = detail;
  const row = (label: string, value: string | null | undefined) =>
    value ? (
      <div className="flex justify-between gap-3 py-1.5 text-sm">
        <dt className="text-muted">{label}</dt>
        <dd className="text-right">{value}</dd>
      </div>
    ) : null;
  return (
    <>
      <div className="flex items-center justify-between gap-2 print:hidden">
        <Link href={`/me/spaces/${id}/records/${entryId}`} className="inline-flex items-center gap-1 text-sm font-medium text-primary">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("backToRecord")}
        </Link>
        <Button variant="secondary" onClick={() => window.print()}>
          <Printer className="h-4 w-4" aria-hidden="true" /> {t("print")}
        </Button>
      </div>
      <h1 className="text-2xl font-semibold" data-testid="acknowledgement">
        {t("acknowledged")}
      </h1>
      <p className="text-sm text-muted">{t(`levels.${answer.evidenceLevel}`)}</p>
      <Card>
        <h2 className="mb-1 text-sm font-semibold">{t("shown")}</h2>
        <dl className="divide-y divide-border">
          {row(t("from"), snapshot.senderName)}
          {row(t("to"), snapshot.recipientLabel)}
          {row(t("amount"), money(snapshot.amountMinor))}
          {row(t("date"), day(snapshot.occurredOn))}
          {row(t("referenceEnd"), snapshot.referenceLast4)}
          {row(t("bank"), snapshot.bank)}
        </dl>
      </Card>
      <Card>
        <h2 className="mb-1 text-sm font-semibold">{t("theirAnswer")}</h2>
        <dl className="divide-y divide-border">
          {row(t("answer"), answerText(answer))}
          {row(t("typedName"), answer.typedName)}
          {row(t("note"), answer.note)}
          {row(t("answeredAt"), when(answer.answeredAt))}
          {row(t("sameAsShown"), answer.matchesSnapshot ? t("yes") : t("no"))}
        </dl>
      </Card>
      {device ? (
        <Card>
          <h2 className="mb-1 text-sm font-semibold">{t("recorded")}</h2>
          <dl className="divide-y divide-border">
            {row(t("network"), device.ip)}
            {row(t("area"), device.area)}
            {row(t("device"), device.userAgent)}
            {row(t("language"), device.language)}
            {row(t("timeZone"), device.timeZone)}
            {row(t("screen"), device.screen)}
            {row(t("seenBefore"), device.seenBefore ? t("yes") : t("no"))}
          </dl>
        </Card>
      ) : null}
      <p className="break-all text-xs text-muted">{t("fingerprint", { hash: detail.snapshotSha256 })}</p>
      <p className="text-xs text-muted">{t("notProof")}</p>
    </>
  );
}

export default function AcknowledgementPage() {
  return (
    <Suspense>
      <Acknowledgement />
    </Suspense>
  );
}
