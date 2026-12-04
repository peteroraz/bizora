"use client";

import { PLAN_MONTHS, parseAmount } from "@bizora/contracts";
import { Badge, Button, Card, FormField, Input, Select, Skeleton } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useCan } from "@/components/admin-shell";
import { ReasonDialog, ShownError } from "@/components/reason-dialog";
import { adminApi } from "@/lib/admin-api";
import { day, when } from "@/lib/format";
import { amount } from "@/lib/money";

type Status = "open" | "offered" | "paid_claimed" | "done" | "closed" | "cancelled";
type Request = {
  id: string;
  reference: string;
  tenantId: string;
  business: string;
  status: Status;
  wantedPlan: string | null;
  months: number | null;
  note: string | null;
  requestedBy: string;
  paidNote: string | null;
  paidClaimedAt: string | null;
  closedReason: string | null;
  createdAt: string;
  offer: { planName: string; months: number; currency: string; priceMinor: string; listPriceMinor: string | null; validUntil: string; message: string | null; by: string | null } | null;
};
type Plan = { code: string; name: string; kind: string; retired: boolean; prices: { months: number; priceMinor: string; currency: string }[] };
type Settings = { companyName: string; companyAddress: string | null; companyContact: string | null; bankName: string | null; accountName: string | null; accountNumber: string | null; paymentNote: string | null };

const TONE: Record<Status, "warning" | "info" | "success" | "neutral"> = { paid_claimed: "warning", open: "info", offered: "success", done: "neutral", closed: "neutral", cancelled: "neutral" };
const CURRENCY = "NGN";

function OfferDialog({ request, plans, onSent }: { request: Request; plans: Plan[]; onSent: () => Promise<void> }) {
  const t = useTranslations("upgrades");
  const wanted = plans.find((plan) => plan.name === request.wantedPlan);
  const [planCode, setPlanCode] = useState(wanted?.code ?? "");
  const [months, setMonths] = useState(String(request.months ?? ""));
  const [price, setPrice] = useState("");
  const [validDays, setValidDays] = useState("7");
  const plan = plans.find((row) => row.code === planCode);
  const list = plan?.prices.find((row) => String(row.months) === months);
  return (
    <ReasonDialog
      title={t("offer.title", { business: request.business })}
      description={t("offer.description")}
      done={t("offer.done")}
      textLabel={t("offer.message")}
      textHint={t("offer.messageHint")}
      textOptional
      trigger={
        <Button size="sm" data-testid={`offer-${request.reference}`}>
          {request.offer ? t("offer.again") : t("offer.open")}
        </Button>
      }
      onConfirm={async (message) => {
        const typed = price.trim() ? parseAmount(price, CURRENCY) : null;
        if (price.trim() && (typed === null || typed <= 0n)) throw new ShownError(t("offer.badPrice"));
        await adminApi(`/plan-requests/${request.id}/offers`, {
          method: "POST",
          body: {
            planCode,
            months: Number(months),
            validDays: Number(validDays) || 7,
            ...(typed ? { priceMinor: typed.toString() } : {}),
            ...(message ? { message } : {}),
          },
        });
        await onSent();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField id={`offer-plan-${request.id}`} label={t("offer.plan")}>
          <Select id={`offer-plan-${request.id}`} value={planCode} onChange={(event) => setPlanCode(event.target.value)} required>
            <option value="">{t("choose")}</option>
            {plans.map((row) => (
              <option key={row.code} value={row.code}>
                {row.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id={`offer-months-${request.id}`} label={t("offer.length")}>
          <Select id={`offer-months-${request.id}`} value={months} onChange={(event) => setMonths(event.target.value)} required>
            <option value="">{t("choose")}</option>
            {PLAN_MONTHS.map((length) => (
              <option key={length} value={length}>
                {t("months", { count: length })}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id={`offer-price-${request.id}`} label={t("offer.price")} hint={list ? t("offer.listPrice", { price: amount(list.priceMinor, list.currency) }) : t("offer.noListPrice")}>
          <Input id={`offer-price-${request.id}`} inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} />
        </FormField>
        <FormField id={`offer-days-${request.id}`} label={t("offer.validDays")}>
          <Input id={`offer-days-${request.id}`} inputMode="numeric" pattern="[0-9]*" value={validDays} onChange={(event) => setValidDays(event.target.value.replace(/\D/g, "").slice(0, 2))} required />
        </FormField>
      </div>
    </ReasonDialog>
  );
}

function BizoraDetails() {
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

/** Upgrade requests from businesses (ADR-088): answer with an offer, then record the payment on the business page. */
export default function UpgradesPage() {
  const t = useTranslations("upgrades");
  const canManage = useCan("billing.manage");
  const [show, setShow] = useState<"open" | "all">("open");
  const [items, setItems] = useState<Request[] | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);

  const load = useCallback(async () => {
    const [requests, list] = await Promise.all([adminApi<{ items: Request[] }>(`/plan-requests?show=${show}`), adminApi<{ items: Plan[] }>("/plans")]);
    setItems(requests.items);
    setPlans(list.items.filter((plan) => plan.kind === "paid" && !plan.retired));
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
              <Card className="space-y-2" data-testid={`request-${request.reference}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <Link href={`/businesses/${request.tenantId}`} className="font-semibold text-primary underline-offset-2 hover:underline">
                      {request.business}
                    </Link>
                    <p className="text-xs text-muted">
                      {request.reference} · {request.requestedBy} · {when(request.createdAt)}
                    </p>
                  </div>
                  <Badge tone={TONE[request.status]}>{t(`status.${request.status}`)}</Badge>
                </div>
                <p className="text-sm">
                  {request.wantedPlan ? t("wants", { plan: request.wantedPlan }) : t("wantsAny")}
                  {request.months ? ` · ${t("months", { count: request.months })}` : ""}
                </p>
                {request.note ? <p className="text-sm text-muted">“{request.note}”</p> : null}
                {request.offer ? (
                  <p className="text-sm">
                    {t("offered", {
                      plan: request.offer.planName,
                      count: request.offer.months,
                      price: amount(request.offer.priceMinor, request.offer.currency),
                      date: day(request.offer.validUntil),
                      by: request.offer.by ?? "",
                    })}
                    {request.offer.listPriceMinor && request.offer.listPriceMinor !== request.offer.priceMinor ? ` ${t("notList", { price: amount(request.offer.listPriceMinor, request.offer.currency) })}` : ""}
                  </p>
                ) : null}
                {request.status === "paid_claimed" ? (
                  <p className="text-sm font-medium text-warning">
                    {t("saysPaid", { when: request.paidClaimedAt ? when(request.paidClaimedAt) : "" })}
                    {request.paidNote ? ` “${request.paidNote}”` : ""}
                  </p>
                ) : null}
                {request.closedReason ? <p className="text-sm text-muted">{t("closedBecause", { reason: request.closedReason })}</p> : null}
                {canManage && ["open", "offered", "paid_claimed"].includes(request.status) ? (
                  <div className="flex flex-wrap gap-2">
                    <OfferDialog request={request} plans={plans} onSent={load} />
                    {request.status === "paid_claimed" ? (
                      <Link href={`/businesses/${request.tenantId}`} className="inline-flex items-center rounded-control px-3 text-sm font-medium text-primary underline underline-offset-2">
                        {t("recordPayment")}
                      </Link>
                    ) : null}
                    <ReasonDialog
                      danger
                      title={t("close.title", { reference: request.reference })}
                      description={t("close.description")}
                      done={t("close.done")}
                      trigger={
                        <Button size="sm" variant="ghost">
                          {t("close.open")}
                        </Button>
                      }
                      onConfirm={async (reason) => {
                        await adminApi(`/plan-requests/${request.id}/close`, { method: "POST", body: { reason } });
                        await load();
                      }}
                    />
                  </div>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}

      <BizoraDetails />
    </div>
  );
}
