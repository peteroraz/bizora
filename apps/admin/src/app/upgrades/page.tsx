"use client";

import { Badge, Button, Card, FormField, Input, Select, Skeleton } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useCan } from "@/components/admin-shell";
import { ReasonDialog } from "@/components/reason-dialog";
import { adminApi } from "@/lib/admin-api";
import { when } from "@/lib/format";
import { amount } from "@/lib/money";

type Status = "open" | "offered" | "paid_claimed" | "payment_recorded" | "done" | "closed" | "cancelled";
type Request = {
  id: string;
  reference: string;
  tenantId: string;
  business: string;
  status: Status;
  wantedPlan: string | null;
  months: number | null;
  priceMinor: string | null;
  currency: string;
  note: string | null;
  requestedBy: string;
  closedReason: string | null;
  createdAt: string;
  updatedAt: string;
};
type Settings = { companyName: string; companyAddress: string | null; companyContact: string | null; bankName: string | null; accountName: string | null; accountNumber: string | null; paymentNote: string | null };

const STATUS_TONE: Record<Status, "warning" | "info" | "success" | "neutral" | "danger"> = {
  paid_claimed: "warning",
  payment_recorded: "warning",
  open: "info",
  offered: "success",
  done: "neutral",
  closed: "neutral",
  cancelled: "neutral",
};

function BukzoraDetails() {
  const t = useTranslations("upgrades.details");
  const canManage = useCan("billing.manage");
  const [saved, setSaved] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);

  const load = useCallback(async () => {
    const data = await adminApi<Settings>("/billing-settings");
    setSaved(data);
    setDraft(data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!saved || !draft) return null;
  const fields = ["companyName", "companyAddress", "companyContact", "bankName", "accountName", "accountNumber", "paymentNote"] as const;
  return (
    <Card className="space-y-3" data-testid="bizora-details">
      <h2 className="text-lg font-semibold">{t("title")}</h2>
      <p className="text-sm text-muted">{t("lead")}</p>
      {saved.bankName && saved.accountNumber ? (
        <p className="text-sm">{t("summary", { bank: saved.bankName, account: saved.accountNumber, name: saved.accountName ?? saved.companyName })}</p>
      ) : (
        <p className="text-sm text-warning">{t("missing")}</p>
      )}
      {canManage ? (
        <ReasonDialog
          title={t("edit")}
          description={t("lead")}
          done={t("done")}
          trigger={
            <Button size="sm" variant="secondary" data-testid="edit-bizora-details">
              {t("edit")}
            </Button>
          }
          onConfirm={async (reason) => {
            await adminApi("/billing-settings", { method: "PUT", body: { ...Object.fromEntries(fields.map((field) => [field, draft[field] ?? ""])), reason } });
            await load();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((field) => (
              <FormField key={field} id={`details-${field}`} label={t(`fields.${field}`)}>
                <Input
                  id={`details-${field}`}
                  value={draft[field] ?? ""}
                  inputMode={field === "accountNumber" ? "numeric" : undefined}
                  required={field === "companyName"}
                  onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
                />
              </FormField>
            ))}
          </div>
        </ReasonDialog>
      ) : null}
    </Card>
  );
}

/**
 * Upgrade requests from businesses (ADR-088, ADR-097): what waits on Bukzora first. Each opens its own page, where
 * staff make the offer, check the payment, and review the upgrade; nothing the business asked for is changed here.
 */
export default function UpgradesPage() {
  const t = useTranslations("upgrades");
  const [show, setShow] = useState<"open" | "all">("open");
  const [items, setItems] = useState<Request[] | null>(null);

  const load = useCallback(async () => {
    setItems((await adminApi<{ items: Request[] }>(`/plan-requests?show=${show}`)).items);
  }, [show]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6" data-testid="upgrades-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">{t("title")}</h1>
          <p className="max-w-2xl text-sm text-muted">{t("lead")}</p>
        </div>
        <Select aria-label={t("show")} value={show} onChange={(event) => setShow(event.target.value as "open" | "all")}>
          <option value="open">{t("showOpen")}</option>
          <option value="all">{t("showAll")}</option>
        </Select>
      </div>

      {items === null ? (
        <Skeleton className="h-40" />
      ) : items.length === 0 ? (
        <Card>
          <p className="text-sm text-muted">{t("empty")}</p>
        </Card>
      ) : (
        <ul className="space-y-3">
          {items.map((request) => (
            <li key={request.id}>
              <Link href={`/upgrades/${request.id}`} className="block rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                <Card className="space-y-1 hover:border-primary" data-testid={`request-${request.reference}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold">{request.business}</p>
                      <p className="text-xs text-muted">
                        {request.reference} · {request.requestedBy} · {when(request.createdAt)}
                      </p>
                    </div>
                    <Badge tone={STATUS_TONE[request.status]}>{t(`status.${request.status}`)}</Badge>
                  </div>
                  <p className="text-sm">
                    {request.wantedPlan && request.months && request.priceMinor
                      ? t("asks", { plan: request.wantedPlan, count: request.months, price: amount(request.priceMinor, request.currency) })
                      : t("asksOld")}
                  </p>
                  {request.note ? <p className="text-sm text-muted">“{request.note}”</p> : null}
                  {request.closedReason ? <p className="text-sm text-muted">{t("closedBecause", { reason: request.closedReason })}</p> : null}
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <BukzoraDetails />
      <Card className="space-y-2">
        <h2 className="text-lg font-semibold">{t("termsCard.title")}</h2>
        <p className="text-sm text-muted">{t("termsCard.lead")}</p>
        <Link href="/upgrades/terms" className="text-sm font-medium text-primary underline underline-offset-2">
          {t("termsCard.open")}
        </Link>
      </Card>
    </div>
  );
}
