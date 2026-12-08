"use client";

import { Badge, Button, Card, Checkbox, Dialog, FormField, Skeleton, Textarea, useToast } from "@bizora/ui";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ReasonDialog } from "@/components/reason-dialog";
import { AdminApiError, adminApi } from "@/lib/admin-api";
import { day, when } from "@/lib/format";
import { amount } from "@/lib/money";

type Status = "open" | "offered" | "paid_claimed" | "payment_recorded" | "done" | "closed" | "cancelled";
type Evidence = {
  id: string;
  amountMinor: string;
  currency: string;
  method: string;
  paidOn: string;
  reference: string | null;
  note: string | null;
  fileType: string;
  submittedBy: string;
  submittedAt: string;
  status: "waiting" | "sent_back" | "recorded" | "rejected";
  againstOffer: string | null;
};
type Detail = {
  request: {
    id: string;
    reference: string;
    status: Status;
    planName: string | null;
    months: number | null;
    priceMinor: string | null;
    currency: string;
    note: string | null;
    requestedBy: string;
    createdAt: string;
    sentBackReason: string | null;
    closedReason: string | null;
    termsVersion: number | null;
    termsAcceptedAt: string | null;
    termsAcceptedBy: string | null;
    recordedBy: string | null;
    recordedAt: string | null;
    confirmedBy: string | null;
    confirmedAt: string | null;
  };
  business: {
    id: string;
    name: string;
    createdAt: string | null;
    owner: { name: string; email: string | null } | null;
    plan: { name: string; endsOn: string | null };
    usage: { max_branches: number; max_staff: number; max_devices: number };
  };
  offer: { planName: string; months: number; priceMinor: string; currency: string; validUntil: string; expired: boolean; termsVersion: number | null; by: string | null; at: string } | null;
  evidence: Evidence[];
  payment: { id: string; number: number; amountMinor: string; method: string; paidOn: string; reference: string | null; voided: boolean } | null;
  can: { offer: boolean; sendBack: boolean; record: boolean; confirm: boolean; close: boolean };
  twoPeople: "someone_else" | "super_admin_may" | null;
  timeline: { action: string; by: string; byKind: "owner" | "staff"; reason: string | null; at: string }[] | null;
};

const TONE: Record<Status, "warning" | "info" | "success" | "neutral"> = { paid_claimed: "warning", payment_recorded: "warning", open: "info", offered: "success", done: "neutral", closed: "neutral", cancelled: "neutral" };

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/**
 * One upgrade request (ADR-097). Everything the business asked and sent, and the business itself, read-only. The
 * actions are the only things staff do: make the offer as asked, send a payment back with a reason, record it as
 * sent, and review the upgrade, confirming or rejecting it. Auditors and super admins see who did each step.
 */
export default function UpgradeRequestPage() {
  const t = useTranslations("upgrades");
  const d = useTranslations("upgrades.detail");
  const toast = useToast();
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Detail | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await adminApi<Detail>(`/plan-requests/${id}`));
    } catch (error) {
      setProblem(error instanceof AdminApiError ? error.message : d("failed"));
    }
  }, [id, d]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(path: string, body: unknown, done: string) {
    const next = await adminApi<Detail>(`/plan-requests/${id}/${path}`, { method: "POST", body });
    setData(next);
    toast.push(done, "success");
  }

  if (problem) {
    return (
      <p className="text-sm text-danger" role="alert">
        {problem}
      </p>
    );
  }
  if (!data) return <Skeleton className="h-64" />;
  const { request, business, offer, evidence, payment, can } = data;
  const latest = evidence[0] ?? null;
  const price = offer?.priceMinor ?? request.priceMinor;
  const method = (value: string) => d(`methods.${value}`);
  const gap = (value: string | null, currency: string) => {
    if (value === null) return null;
    const minor = BigInt(value);
    if (minor === 0n) return d("exact");
    return minor < 0n ? d("short", { amount: amount((-minor).toString(), currency) }) : d("more", { amount: amount(minor.toString(), currency) });
  };

  return (
    <div className="space-y-6" data-testid="upgrade-request">
      <Link href="/upgrades" className="text-sm text-primary underline-offset-2 hover:underline">
        {d("back")}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{d("title", { reference: request.reference, business: business.name })}</h1>
          <p className="text-sm text-muted">{d("lead")}</p>
        </div>
        <Badge tone={TONE[request.status]}>{t(`status.${request.status}`)}</Badge>
      </div>

      {/* What to do next, by whoever can. */}
      <Card className="space-y-3" data-testid="upgrade-actions">
        <h2 className="font-semibold">{d("next.title")}</h2>
        <p className="text-sm">{d(`next.${request.status}`)}</p>
        {data.twoPeople === "someone_else" ? <p className="text-sm text-warning">{d("twoPeople.someoneElse", { name: request.recordedBy ?? "" })}</p> : null}
        {data.twoPeople === "super_admin_may" ? <p className="text-sm text-warning">{d("twoPeople.superAdmin")}</p> : null}
        {latest && request.status === "paid_claimed" && !can.record && can.sendBack ? <p className="text-sm text-danger">{d("cannotRecordShort")}</p> : null}
        <div className="flex flex-wrap gap-2">
          {can.offer && request.planName && request.months && request.priceMinor ? (
            <ConfirmDialog
              title={d("offer.title")}
              description={d("offer.description")}
              confirmLabel={d("offer.send")}
              trigger={<Button data-testid="make-offer">{d("offer.open")}</Button>}
              onConfirm={() => act("offer", {}, d("offer.done"))}
            >
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <Row label={d("plan")}>{request.planName}</Row>
                <Row label={d("length")}>{t("months", { count: request.months })}</Row>
                <Row label={d("price")}>{amount(request.priceMinor, request.currency)}</Row>
                <Row label={d("validFor")}>{d("sevenDays")}</Row>
              </dl>
            </ConfirmDialog>
          ) : null}
          {can.record && latest ? (
            <RecordDialog
              evidence={latest}
              offerPrice={price}
              method={method}
              onConfirm={() => act("record", { seenInAccount: true }, d("record.done"))}
            />
          ) : null}
          {can.sendBack ? (
            <ReasonDialog
              title={d("sendBack.title")}
              description={d("sendBack.description")}
              done={d("sendBack.done")}
              textLabel={d("sendBack.label")}
              trigger={
                <Button variant="secondary" data-testid="send-back">
                  {d("sendBack.open")}
                </Button>
              }
              onConfirm={(reason) => act("send-back", { reason }, d("sendBack.done")).then(() => undefined)}
            />
          ) : null}
          {can.confirm && payment ? (
            <ReviewDialog
              data={data}
              method={method}
              onConfirm={() => act("confirm", {}, d("review.confirmed"))}
              onReject={(reason) => act("reject", { reason }, d("review.rejected"))}
            />
          ) : null}
          {can.close ? (
            <ReasonDialog
              danger
              title={t("close.title", { reference: request.reference })}
              description={t("close.description")}
              done={t("close.done")}
              trigger={
                <Button variant="ghost" size="sm">
                  {t("close.open")}
                </Button>
              }
              onConfirm={(reason) => act("close", { reason }, t("close.done")).then(() => undefined)}
            />
          ) : null}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-2" data-testid="upgrade-asked">
          <h2 className="font-semibold">{d("asked.title")}</h2>
          <p className="text-xs text-muted">{d("asked.lead")}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <Row label={d("plan")}>{request.planName ?? "—"}</Row>
            <Row label={d("length")}>{request.months ? t("months", { count: request.months }) : "—"}</Row>
            <Row label={d("price")}>{request.priceMinor ? amount(request.priceMinor, request.currency) : d("noPrice")}</Row>
            <Row label={d("askedBy")}>{`${request.requestedBy} · ${when(request.createdAt)}`}</Row>
            {request.note ? <Row label={d("note")}>“{request.note}”</Row> : null}
          </dl>
        </Card>

        <Card className="space-y-2" data-testid="upgrade-business">
          <h2 className="font-semibold">{d("business.title")}</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <Row label={d("business.name")}>{business.name}</Row>
            {business.owner ? <Row label={d("business.owner")}>{[business.owner.name, business.owner.email].filter(Boolean).join(" · ")}</Row> : null}
            <Row label={d("business.planNow")}>{business.plan.endsOn ? d("business.planUntil", { plan: business.plan.name, date: day(business.plan.endsOn) }) : business.plan.name}</Row>
            <Row label={d("business.size")}>{d("business.usage", { shops: business.usage.max_branches, staff: business.usage.max_staff, devices: business.usage.max_devices })}</Row>
            {business.createdAt ? <Row label={d("business.since")}>{day(business.createdAt.slice(0, 10))}</Row> : null}
          </dl>
          <Link href={`/businesses/${business.id}`} className="text-sm font-medium text-primary underline underline-offset-2" data-testid="see-business">
            {d("business.everything")}
          </Link>
        </Card>

        {offer ? (
          <Card className="space-y-2" data-testid="upgrade-offer">
            <h2 className="font-semibold">{d("offerCard.title")}</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <Row label={d("plan")}>{`${offer.planName}, ${t("months", { count: offer.months })}`}</Row>
              <Row label={d("price")}>{amount(offer.priceMinor, offer.currency)}</Row>
              <Row label={d("offerCard.validUntil")}>{`${day(offer.validUntil)}${offer.expired ? ` · ${d("offerCard.ended")}` : ""}`}</Row>
              <Row label={d("offerCard.sentBy")}>{`${offer.by ?? "—"} · ${when(offer.at)}`}</Row>
              <Row label={d("offerCard.terms")}>
                {request.termsAcceptedAt && request.termsVersion === offer.termsVersion
                  ? d("offerCard.accepted", { version: offer.termsVersion ?? 0, name: request.termsAcceptedBy ?? "", when: when(request.termsAcceptedAt) })
                  : d("offerCard.notAccepted", { version: offer.termsVersion ?? 0 })}
              </Row>
            </dl>
            {request.sentBackReason && request.status === "offered" ? <p className="text-sm text-warning">{d("offerCard.sentBack", { reason: request.sentBackReason })}</p> : null}
          </Card>
        ) : null}

        {evidence.length > 0 ? (
          <Card className="space-y-3" data-testid="upgrade-evidence">
            <h2 className="font-semibold">{d("evidence.title")}</h2>
            <ul className="space-y-3">
              {evidence.map((row) => (
                <li key={row.id} className="space-y-1 rounded-control border border-border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold tabular-nums">{amount(row.amountMinor, row.currency)}</span>
                    <Badge tone={row.status === "waiting" ? "warning" : row.status === "recorded" ? "success" : "neutral"}>{d(`evidence.status.${row.status}`)}</Badge>
                  </div>
                  <p>{d("evidence.line", { method: method(row.method), date: day(row.paidOn) })}</p>
                  {row.reference ? <p>{d("evidence.reference", { reference: row.reference })}</p> : null}
                  {row.note ? <p className="text-muted">“{row.note}”</p> : null}
                  {gap(row.againstOffer, row.currency) ? <p className={row.againstOffer?.startsWith("-") ? "text-danger" : "text-muted"}>{gap(row.againstOffer, row.currency)}</p> : null}
                  <p className="text-xs text-muted">{d("evidence.sentBy", { name: row.submittedBy, when: when(row.submittedAt) })}</p>
                  <a className="text-primary underline underline-offset-2" href={`/api/admin/v1/plan-requests/${request.id}/evidence/${row.id}`} target="_blank" rel="noreferrer" data-testid="view-evidence">
                    {row.fileType === "application/pdf" ? d("evidence.viewPdf") : d("evidence.viewPhoto")}
                  </a>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        {payment ? (
          <Card className="space-y-2" data-testid="upgrade-payment">
            <h2 className="font-semibold">{d("payment.title")}</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <Row label={d("payment.number")}>{`${d("payment.numbered", { number: payment.number })}${payment.voided ? ` · ${d("payment.voided")}` : ""}`}</Row>
              <Row label={d("price")}>{amount(payment.amountMinor, request.currency)}</Row>
              <Row label={d("payment.how")}>{d("evidence.line", { method: method(payment.method), date: day(payment.paidOn) })}</Row>
              {request.recordedBy ? <Row label={d("payment.recordedBy")}>{`${request.recordedBy}${request.recordedAt ? ` · ${when(request.recordedAt)}` : ""}`}</Row> : null}
              {request.confirmedBy ? <Row label={d("payment.confirmedBy")}>{`${request.confirmedBy}${request.confirmedAt ? ` · ${when(request.confirmedAt)}` : ""}`}</Row> : null}
            </dl>
          </Card>
        ) : null}
      </div>

      {data.timeline ? (
        <Card className="space-y-3" data-testid="upgrade-timeline">
          <h2 className="font-semibold">{d("timeline.title")}</h2>
          <p className="text-xs text-muted">{d("timeline.lead")}</p>
          <ol className="space-y-2 text-sm">
            {data.timeline.map((step, index) => (
              <li key={`${step.at}-${index}`} className="flex flex-wrap gap-x-2 border-l-2 border-border pl-3">
                <span className="font-medium">{d(`timeline.actions.${step.action}`)}</span>
                <span>{step.byKind === "owner" ? d("timeline.byOwner", { name: step.by }) : d("timeline.byStaff", { name: step.by })}</span>
                <span className="text-muted">{when(step.at)}</span>
                {step.reason ? <span className="basis-full text-muted">“{step.reason}”</span> : null}
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
    </div>
  );
}

/** A yes-or-no step with what it will do shown read-only, and nothing to type. */
function ConfirmDialog({ title, description, confirmLabel, trigger, children, onConfirm, ready = true }: { title: string; description: string; confirmLabel: string; trigger: ReactNode; children: ReactNode; onConfirm: () => Promise<void>; ready?: boolean }) {
  const d = useTranslations("upgrades.detail");
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => (setOpen(next), next ? undefined : setProblem(null))} title={title} description={description} trigger={trigger}>
      <div className="space-y-4">
        {children}
        {problem ? (
          <p className="text-sm text-danger" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            {d("cancel")}
          </Button>
          <Button
            type="button"
            disabled={working || !ready}
            onClick={async () => {
              setWorking(true);
              setProblem(null);
              try {
                await onConfirm();
                setOpen(false);
              } catch (error) {
                setProblem(error instanceof AdminApiError ? error.message : d("failed"));
              } finally {
                setWorking(false);
              }
            }}
          >
            {working ? d("working") : confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function RecordDialog({ evidence, offerPrice, method, onConfirm }: { evidence: Evidence; offerPrice: string | null; method: (value: string) => string; onConfirm: () => Promise<void> }) {
  const d = useTranslations("upgrades.detail");
  const [seen, setSeen] = useState(false);
  return (
    <ConfirmDialog
      title={d("record.title")}
      description={d("record.description")}
      confirmLabel={d("record.confirm")}
      ready={seen}
      trigger={<Button data-testid="record-payment">{d("record.open")}</Button>}
      onConfirm={onConfirm}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm" data-testid="record-summary">
        <Row label={d("record.amount")}>{amount(evidence.amountMinor, evidence.currency)}</Row>
        {offerPrice ? <Row label={d("record.offer")}>{amount(offerPrice, evidence.currency)}</Row> : null}
        <Row label={d("record.method")}>{method(evidence.method)}</Row>
        <Row label={d("record.paidOn")}>{day(evidence.paidOn)}</Row>
        <Row label={d("record.reference")}>{evidence.reference ?? "—"}</Row>
      </dl>
      <Checkbox label={d("record.seen")} checked={seen} onCheckedChange={(value) => setSeen(value === true)} data-testid="seen-in-account" />
    </ConfirmDialog>
  );
}

/** "Upgrade plan": the whole request to review, read-only, then confirm or reject (with a reason). */
function ReviewDialog({ data, method, onConfirm, onReject }: { data: Detail; method: (value: string) => string; onConfirm: () => Promise<void>; onReject: (reason: string) => Promise<void> }) {
  const t = useTranslations("upgrades");
  const d = useTranslations("upgrades.detail");
  const [open, setOpen] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { request, business, offer, payment } = data;
  const latest = data.evidence.find((row) => row.status === "recorded") ?? data.evidence[0];

  async function run(step: () => Promise<void>) {
    setWorking(true);
    setProblem(null);
    try {
      await step();
      setOpen(false);
    } catch (error) {
      setProblem(error instanceof AdminApiError ? error.message : d("failed"));
    } finally {
      setWorking(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setRejecting(false);
          setReason("");
          setProblem(null);
        }
      }}
      title={d("review.title", { reference: request.reference })}
      description={d("review.description")}
      trigger={<Button data-testid="upgrade-plan">{d("review.open")}</Button>}
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm" data-testid="review-summary">
          <Row label={d("business.name")}>{business.name}</Row>
          <Row label={d("business.planNow")}>{business.plan.name}</Row>
          <Row label={d("review.newPlan")}>{offer ? `${offer.planName}, ${t("months", { count: offer.months })}` : `${request.planName ?? ""}`}</Row>
          <Row label={d("price")}>{offer ? amount(offer.priceMinor, offer.currency) : "—"}</Row>
          <Row label={d("review.terms")}>{request.termsAcceptedBy ? d("review.termsLine", { version: request.termsVersion ?? 0, name: request.termsAcceptedBy }) : "—"}</Row>
          {payment ? <Row label={d("review.paid")}>{`${amount(payment.amountMinor, request.currency)} · ${method(payment.method)} · ${day(payment.paidOn)}${payment.reference ? ` · ${payment.reference}` : ""}`}</Row> : null}
          {latest ? <Row label={d("review.sentBy")}>{`${latest.submittedBy} · ${when(latest.submittedAt)}`}</Row> : null}
          <Row label={d("payment.recordedBy")}>{request.recordedBy ?? "—"}</Row>
        </dl>
        <p className="text-sm text-muted">{d("review.starts")}</p>
        {rejecting ? (
          <FormField id="reject-reason" label={d("review.why")} hint={d("review.whyHint")}>
            <Textarea id="reject-reason" value={reason} minLength={5} maxLength={300} onChange={(event) => setReason(event.target.value)} />
          </FormField>
        ) : null}
        {problem ? (
          <p className="text-sm text-danger" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          {rejecting ? (
            <>
              <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>
                {d("cancel")}
              </Button>
              <Button type="button" variant="danger" disabled={working || reason.trim().length < 5} onClick={() => void run(() => onReject(reason.trim()))} data-testid="reject-confirm">
                {d("review.rejectConfirm")}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="secondary" onClick={() => setRejecting(true)} data-testid="reject-upgrade">
                {d("review.reject")}
              </Button>
              <Button type="button" disabled={working} onClick={() => void run(onConfirm)} data-testid="confirm-upgrade">
                {working ? d("working") : d("review.confirm")}
              </Button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
