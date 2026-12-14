"use client";

import { Button, Card, FormField, Skeleton, Textarea } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useCan } from "@/components/admin-shell";
import { ReasonDialog } from "@/components/reason-dialog";
import { adminApi } from "@/lib/admin-api";
import { when } from "@/lib/format";

type Version = { version: number; paymentConditions: string; refundPolicy: string; reason: string; by: string | null; at: string };

/**
 * Bukzora's payment conditions and refund policy for plans (ADR-097). Owners accept a version before they pay.
 * A change is a new version, with a reason; offers already sent keep the version they were sent with.
 */
export default function UpgradeTermsPage() {
  const t = useTranslations("upgrades.termsPage");
  const canChange = useCan("terms.manage");
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [draft, setDraft] = useState({ paymentConditions: "", refundPolicy: "" });

  const load = useCallback(async () => {
    const data = await adminApi<{ items: Version[] }>("/billing-terms");
    setVersions(data.items);
    if (data.items[0]) setDraft({ paymentConditions: data.items[0].paymentConditions, refundPolicy: data.items[0].refundPolicy });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!versions) return <Skeleton className="h-64" />;
  const [current, ...older] = versions;
  return (
    <div className="space-y-6" data-testid="upgrade-terms">
      <Link href="/upgrades" className="text-sm text-primary underline-offset-2 hover:underline">
        {t("back")}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="max-w-2xl text-sm text-muted">{t("lead")}</p>
      </div>
      {current ? (
        <Card className="space-y-3">
          <h2 className="font-semibold">{t("current", { version: current.version })}</h2>
          <p className="text-xs text-muted">{t("by", { name: current.by ?? t("bizora"), when: when(current.at), reason: current.reason })}</p>
          <h3 className="text-sm font-medium">{t("conditions")}</h3>
          <p className="whitespace-pre-line text-sm">{current.paymentConditions}</p>
          <h3 className="text-sm font-medium">{t("refund")}</h3>
          <p className="whitespace-pre-line text-sm" data-testid="current-refund-policy">
            {current.refundPolicy}
          </p>
        </Card>
      ) : null}
      {canChange ? (
        <ReasonDialog
          title={t("change")}
          description={t("changeLead")}
          done={t("saved")}
          trigger={<Button data-testid="change-terms">{t("change")}</Button>}
          onConfirm={async (reason) => {
            await adminApi("/billing-terms", { method: "POST", body: { ...draft, reason } });
            await load();
          }}
        >
          <FormField id="terms-conditions" label={t("conditions")}>
            <Textarea id="terms-conditions" rows={6} maxLength={3000} value={draft.paymentConditions} onChange={(event) => setDraft({ ...draft, paymentConditions: event.target.value })} />
          </FormField>
          <FormField id="terms-refund" label={t("refund")}>
            <Textarea id="terms-refund" rows={10} maxLength={8000} value={draft.refundPolicy} onChange={(event) => setDraft({ ...draft, refundPolicy: event.target.value })} />
          </FormField>
        </ReasonDialog>
      ) : null}
      {older.length > 0 ? (
        <Card className="space-y-2">
          <h2 className="font-semibold">{t("older")}</h2>
          <ul className="space-y-2 text-sm">
            {older.map((row) => (
              <li key={row.version}>
                <details>
                  <summary className="cursor-pointer">{t("version", { version: row.version, when: when(row.at), name: row.by ?? t("bizora") })}</summary>
                  <p className="mt-2 text-xs text-muted">{row.reason}</p>
                  <p className="mt-2 whitespace-pre-line">{row.paymentConditions}</p>
                  <p className="mt-2 whitespace-pre-line">{row.refundPolicy}</p>
                </details>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
