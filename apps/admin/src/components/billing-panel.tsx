"use client";

import { BILLING_PAYMENT_METHODS, PAYMENT_PROOF_MAX_BYTES, parseAmount } from "@bizora/contracts";
import { fitPicture, PICTURE_FITS, toBase64 } from "@bizora/ui/picture";
import { Badge, Button, FormField, Input, Select, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { adminApi } from "@/lib/admin-api";
import { useCan } from "@/lib/admin-context";
import { day } from "@/lib/format";
import { amount } from "@/lib/money";
import { ReasonDialog, ShownError } from "./reason-dialog";
import { Section } from "./section";

type State = "running" | "waiting" | "over" | "ended";
type Billing = {
  today: string;
  basePlan: string;
  current: { code: string; name: string; endsOn: string | null; daysLeft: number | null; source: "payment" | "free_time" | null };
  subscriptions: {
    id: string;
    planName: string;
    startsOn: string;
    endsOn: string;
    source: "payment" | "free_time";
    months: number | null;
    reason: string | null;
    createdBy: string;
    endReason: string | null;
    state: State;
  }[];
  payments: {
    id: string;
    reference: string;
    amountMinor: string;
    currency: string;
    method: (typeof BILLING_PAYMENT_METHODS)[number];
    bankReference: string | null;
    paidOn: string;
    note: string | null;
    hasProof: boolean;
    recordedBy: string;
    voidedAt: string | null;
    voidReason: string | null;
    usedBySubscription: boolean;
  }[];
};
type Plan = { code: string; name: string; kind: "free" | "paid" | "internal"; retired: boolean; prices: { months: number; priceMinor: string; currency: string }[] };

const CURRENCY = "NGN";
const STATE_TONE: Record<State, "success" | "info" | "neutral" | "warning"> = { running: "success", waiting: "info", over: "neutral", ended: "warning" };

/** A photo of any size is shrunk to fit (ADR-091); a PDF is sent as it is, so it must be under 1 MB already. */
async function readProof(file: File): Promise<{ contentType: "image/jpeg" | "image/png" | "application/pdf"; dataBase64: string }> {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    if (file.size > PAYMENT_PROOF_MAX_BYTES) throw new Error("too-large");
    return { contentType: "application/pdf", dataBase64: toBase64(new Uint8Array(await file.arrayBuffer())) };
  }
  const fitted = await fitPicture(file, PICTURE_FITS.proof);
  if (!("dataBase64" in fitted)) throw new Error(fitted.problem);
  return { contentType: fitted.contentType, dataBase64: fitted.dataBase64 };
}

/** Plan and payments for one business (ADR-087): record a payment, switch a plan on, give free time, end or void with a reason. */
export function BillingPanel({ tenantId }: { tenantId: string }) {
  const t = useTranslations("billing");
  const canRead = useCan("billing.read");
  const canManage = useCan("billing.manage");
  const [billing, setBilling] = useState<Billing | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [payment, setPayment] = useState({ amount: "", method: "transfer" as (typeof BILLING_PAYMENT_METHODS)[number], reference: "", paidOn: "", file: null as File | null });
  const [start, setStart] = useState({ planCode: "", months: "", paymentId: "", when: "after_current" as "today" | "after_current" });
  const [free, setFree] = useState({ planCode: "", days: "14", when: "today" as "today" | "after_current" });

  const load = useCallback(async () => {
    const [data, list] = await Promise.all([adminApi<Billing>(`/businesses/${tenantId}/billing`), adminApi<{ items: Plan[] }>("/plans")]);
    setBilling(data);
    setPlans(list.items.filter((plan) => plan.kind === "paid" && !plan.retired));
    setPayment((current) => ({ ...current, paidOn: current.paidOn || data.today }));
  }, [tenantId]);

  useEffect(() => {
    if (canRead) void load();
  }, [canRead, load]);

  if (!canRead || !billing) return null;
  const unused = billing.payments.filter((row) => !row.voidedAt && !row.usedBySubscription);
  const chosen = plans.find((plan) => plan.code === start.planCode);
  const chosenPrice = chosen?.prices.find((price) => String(price.months) === start.months);
  const chosenPayment = unused.find((row) => row.id === start.paymentId);
  const mismatch = chosenPrice && chosenPayment && chosenPrice.priceMinor !== chosenPayment.amountMinor;
  const { current } = billing;

  return (
    <Section title={t("title")}>
      <div className="space-y-1" data-testid="billing-current">
        <p className="text-sm">
          <span className="font-medium">{current.name}</span>
          {current.endsOn
            ? ` · ${t(current.source === "free_time" ? "freeUntil" : "paidUntil", { date: day(current.endsOn), days: current.daysLeft ?? 0 })}`
            : ` · ${t("noEnd")}`}
        </p>
        <p className="text-xs text-muted">{t("lead")}</p>
      </div>

      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <ReasonDialog
            title={t("record.title")}
            description={t("record.description")}
            done={t("record.done")}
            trigger={
              <Button variant="secondary" data-testid="record-payment">
                {t("record.open")}
              </Button>
            }
            onConfirm={async (note) => {
              const minor = parseAmount(payment.amount, CURRENCY);
              if (minor === null || minor <= 0n) throw new ShownError(t("record.badAmount"));
              const proof = payment.file ? await readProof(payment.file).catch(() => null) : undefined;
              if (proof === null) throw new ShownError(t("record.badFile"));
              await adminApi(`/businesses/${tenantId}/payments`, {
                method: "POST",
                body: {
                  amountMinor: minor.toString(),
                  currency: CURRENCY,
                  method: payment.method,
                  paidOn: payment.paidOn,
                  note,
                  ...(payment.reference.trim() ? { reference: payment.reference.trim() } : {}),
                  ...(proof ? { proof } : {}),
                },
              });
              setPayment({ amount: "", method: "transfer", reference: "", paidOn: billing.today, file: null });
              await load();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField id="pay-amount" label={t("record.amount")}>
                <Input id="pay-amount" inputMode="decimal" value={payment.amount} onChange={(event) => setPayment({ ...payment, amount: event.target.value })} required />
              </FormField>
              <FormField id="pay-method" label={t("record.method")}>
                <Select id="pay-method" value={payment.method} onChange={(event) => setPayment({ ...payment, method: event.target.value as typeof payment.method })}>
                  {BILLING_PAYMENT_METHODS.map((method) => (
                    <option key={method} value={method}>
                      {t(`methods.${method}`)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField id="pay-date" label={t("record.paidOn")}>
                <Input id="pay-date" type="date" max={billing.today} value={payment.paidOn} onChange={(event) => setPayment({ ...payment, paidOn: event.target.value })} required />
              </FormField>
              <FormField id="pay-ref" label={t("record.reference")}>
                <Input id="pay-ref" value={payment.reference} maxLength={120} onChange={(event) => setPayment({ ...payment, reference: event.target.value })} />
              </FormField>
            </div>
            <FormField id="pay-proof" label={t("record.proof")} hint={t("record.proofHint")}>
              <Input id="pay-proof" type="file" accept="image/*,application/pdf" onChange={(event) => setPayment({ ...payment, file: event.target.files?.[0] ?? null })} />
            </FormField>
          </ReasonDialog>

          <ReasonDialog
            title={t("start.title")}
            description={t("start.description")}
            done={t("start.done")}
            trigger={
              <Button variant="secondary" data-testid="start-plan" disabled={unused.length === 0}>
                {t("start.open")}
              </Button>
            }
            onConfirm={async (note) => {
              await adminApi(`/businesses/${tenantId}/subscriptions`, {
                method: "POST",
                body: { source: "payment", planCode: start.planCode, months: Number(start.months), paymentId: start.paymentId, start: start.when, reason: note },
              });
              setStart({ planCode: "", months: "", paymentId: "", when: "after_current" });
              await load();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField id="start-plan-code" label={t("start.plan")}>
                <Select id="start-plan-code" value={start.planCode} onChange={(event) => setStart({ ...start, planCode: event.target.value, months: "" })} required>
                  <option value="">{t("choose")}</option>
                  {plans.filter((plan) => plan.prices.length > 0).map((plan) => (
                    <option key={plan.code} value={plan.code}>
                      {plan.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField id="start-months" label={t("start.length")}>
                <Select id="start-months" value={start.months} onChange={(event) => setStart({ ...start, months: event.target.value })} required disabled={!chosen}>
                  <option value="">{t("choose")}</option>
                  {chosen?.prices.map((price) => (
                    <option key={price.months} value={price.months}>
                      {t("start.lengthOption", { count: price.months, price: amount(price.priceMinor, price.currency) })}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField id="start-payment" label={t("start.payment")}>
                <Select id="start-payment" value={start.paymentId} onChange={(event) => setStart({ ...start, paymentId: event.target.value })} required>
                  <option value="">{t("choose")}</option>
                  {unused.map((row) => (
                    <option key={row.id} value={row.id}>
                      {`${row.reference} · ${amount(row.amountMinor, row.currency)} · ${day(row.paidOn)}`}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField id="start-when" label={t("start.when")}>
                <Select id="start-when" value={start.when} onChange={(event) => setStart({ ...start, when: event.target.value as typeof start.when })}>
                  <option value="after_current">{t("afterCurrent")}</option>
                  <option value="today">{t("today")}</option>
                </Select>
              </FormField>
            </div>
            {mismatch ? (
              <p className="text-sm text-warning" role="status">
                {t("start.mismatch", { paid: amount(chosenPayment.amountMinor, chosenPayment.currency), price: amount(chosenPrice.priceMinor, chosenPrice.currency) })}
              </p>
            ) : null}
          </ReasonDialog>

          <ReasonDialog
            title={t("free.title")}
            description={t("free.description")}
            done={t("free.done")}
            trigger={
              <Button variant="secondary" data-testid="give-free-time">
                {t("free.open")}
              </Button>
            }
            onConfirm={async (reason) => {
              await adminApi(`/businesses/${tenantId}/subscriptions`, {
                method: "POST",
                body: { source: "free_time", planCode: free.planCode, days: Number(free.days), start: free.when, reason },
              });
              await load();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <FormField id="free-plan" label={t("start.plan")}>
                <Select id="free-plan" value={free.planCode} onChange={(event) => setFree({ ...free, planCode: event.target.value })} required>
                  <option value="">{t("choose")}</option>
                  {plans.map((plan) => (
                    <option key={plan.code} value={plan.code}>
                      {plan.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField id="free-days" label={t("free.days")}>
                <Input id="free-days" inputMode="numeric" pattern="[0-9]*" value={free.days} onChange={(event) => setFree({ ...free, days: event.target.value.replace(/\D/g, "").slice(0, 3) })} required />
              </FormField>
              <FormField id="free-when" label={t("start.when")}>
                <Select id="free-when" value={free.when} onChange={(event) => setFree({ ...free, when: event.target.value as typeof free.when })}>
                  <option value="today">{t("today")}</option>
                  <option value="after_current">{t("afterCurrent")}</option>
                </Select>
              </FormField>
            </div>
          </ReasonDialog>
        </div>
      ) : null}

      <h3 className="text-sm font-semibold">{t("periods")}</h3>
      {billing.subscriptions.length === 0 ? (
        <p className="text-sm text-muted">{t("noPeriods", { plan: billing.basePlan })}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("columns.plan")}</TableHead>
              <TableHead>{t("columns.dates")}</TableHead>
              <TableHead>{t("columns.how")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {billing.subscriptions.map((row) => (
              <TableRow key={row.id} data-testid={`period-${row.state}`}>
                <TableCell>
                  <p className="font-medium">{row.planName}</p>
                  <Badge tone={STATE_TONE[row.state]}>{t(`states.${row.state}`)}</Badge>
                </TableCell>
                <TableCell className="text-sm tabular-nums">
                  {day(row.startsOn)} – {day(row.endsOn)}
                </TableCell>
                <TableCell className="text-sm">
                  <p>{row.source === "payment" ? t("paidMonths", { count: row.months ?? 0 }) : t("freeTime")}</p>
                  <p className="text-xs text-muted">
                    {row.createdBy}
                    {row.reason ? ` · ${row.reason}` : ""}
                    {row.endReason ? ` · ${t("endedBecause", { reason: row.endReason })}` : ""}
                  </p>
                </TableCell>
                <TableCell className="text-right">
                  {canManage && (row.state === "running" || row.state === "waiting") ? (
                    <ReasonDialog
                      danger
                      title={t("end.title", { plan: row.planName })}
                      description={t("end.description")}
                      done={t("end.done")}
                      trigger={
                        <Button size="sm" variant="ghost" data-testid={`end-${row.id}`}>
                          {t("end.open")}
                        </Button>
                      }
                      onConfirm={async (reason) => {
                        await adminApi(`/businesses/${tenantId}/subscriptions/${row.id}/end`, { method: "POST", body: { reason } });
                        await load();
                      }}
                    />
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <h3 className="text-sm font-semibold">{t("payments")}</h3>
      {billing.payments.length === 0 ? (
        <p className="text-sm text-muted">{t("noPayments")}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("columns.payment")}</TableHead>
              <TableHead className="text-right">{t("columns.amount")}</TableHead>
              <TableHead>{t("columns.recorded")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {billing.payments.map((row) => (
              <TableRow key={row.id} data-testid={`payment-${row.reference}`}>
                <TableCell className="text-sm">
                  <p className={row.voidedAt ? "font-medium line-through" : "font-medium"}>
                    {row.reference} · {t(`methods.${row.method}`)}
                  </p>
                  <p className="text-xs text-muted">
                    {day(row.paidOn)}
                    {row.bankReference ? ` · ${row.bankReference}` : ""}
                  </p>
                  {row.voidedAt ? <p className="text-xs text-danger">{t("voided", { reason: row.voidReason ?? "" })}</p> : null}
                </TableCell>
                <TableCell className="text-right tabular-nums">{amount(row.amountMinor, row.currency)}</TableCell>
                <TableCell className="text-sm">
                  <p>{row.recordedBy}</p>
                  {row.note ? <p className="text-xs text-muted">{row.note}</p> : null}
                  <p className="text-xs text-muted">{row.usedBySubscription ? t("used") : row.voidedAt ? "" : t("notUsed")}</p>
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex flex-wrap justify-end gap-2">
                    <a className="text-sm text-primary underline underline-offset-2" href={`/api/admin/v1/businesses/${tenantId}/payments/${row.id}/receipt`} target="_blank" rel="noreferrer">
                      {t("receipt")}
                    </a>
                    {row.hasProof ? (
                      <a className="text-sm text-primary underline underline-offset-2" href={`/api/admin/v1/businesses/${tenantId}/payments/${row.id}/proof`} target="_blank" rel="noreferrer">
                        {t("proof")}
                      </a>
                    ) : null}
                    {canManage && !row.voidedAt && !row.usedBySubscription ? (
                      <ReasonDialog
                        danger
                        title={t("void.title", { reference: row.reference })}
                        description={t("void.description")}
                        done={t("void.done")}
                        trigger={
                          <Button size="sm" variant="ghost">
                            {t("void.open")}
                          </Button>
                        }
                        onConfirm={async (reason) => {
                          await adminApi(`/businesses/${tenantId}/payments/${row.id}/void`, { method: "POST", body: { reason } });
                          await load();
                        }}
                      />
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}
