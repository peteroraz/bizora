"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { Permission } from "@bizora/contracts";
import { Badge, Button, buttonVariants, Card, EmptyState, PageHeader, useToast } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatPhone, formatWhen } from "../../../i18n/format";
import { api } from "../../../lib/api";
import { can } from "../../../lib/access";
import { useAccess, usePlace } from "../../../lib/access-context";
import { OnlineOrders } from "../../../components/online-orders";

type Enquiry = {
  id: string;
  name: string;
  phoneE164: string;
  location: string | null;
  comment: string | null;
  itemName: string | null;
  status: "new" | "handled";
  handledAt: string | null;
  handledByName: string | null;
  customerId: string | null;
  via: string | null;
  createdAt: string;
};

/**
 * Orders and enquiries from the storefront (ADR-080, ADR-092), for the owner, managers and the people the owner
 * chose. Orders open first: they are customers waiting to buy.
 */
export default function OrdersAndEnquiriesPage() {
  const t = useTranslations("enquiries");
  const access = useAccess();
  const [kind, setKind] = useState<"orders" | "enquiries">("orders");
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "enquiries") setKind("enquiries");
  }, []);
  if (!access.receivesEnquiries) return <EmptyState title={t("pageTitle")} description={t("noAccess")} />;
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title={t("pageTitle")} intro={t("pageLead")} />
      <div className="flex gap-2 border-b border-border" role="tablist" aria-label={t("pageTitle")}>
        {(["orders", "enquiries"] as const).map((entry) => (
          <button
            key={entry}
            type="button"
            role="tab"
            aria-selected={kind === entry}
            className={`-mb-px min-h-11 border-b-2 px-3 text-sm font-medium ${kind === entry ? "border-primary text-foreground" : "border-transparent text-muted"}`}
            onClick={() => setKind(entry)}
          >
            {t(`kinds.${entry}`)}
          </button>
        ))}
      </div>
      {kind === "orders" ? <OnlineOrders /> : <Enquiries />}
    </div>
  );
}

/** Enquiries: reply on WhatsApp or call, mark handled, and save the person as a customer (ADR-080). */
function Enquiries() {
  const t = useTranslations("enquiries");
  const share = useTranslations("share");
  const access = useAccess();
  const place = usePlace();
  const locale = useFormatLocale();
  const toast = useToast();
  const [status, setStatus] = useState<"new" | "handled">("new");
  const [items, setItems] = useState<Enquiry[] | null>(null);
  const [newCount, setNewCount] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const canSaveCustomer = can(access, Permission.CUSTOMERS_MANAGE, Permission.CUSTOMERS_ADD);

  const load = useCallback(async () => {
    const response = await api(`/api/v1/enquiries?status=${status}`).catch(() => null);
    if (!response?.ok) {
      setItems([]);
      return;
    }
    const payload = (await response.json()).data;
    setItems(payload.items);
    setNewCount(payload.newCount);
  }, [status]);

  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  async function change(enquiry: Enquiry, body: Record<string, unknown>) {
    setBusy(enquiry.id);
    const response = await api(`/api/v1/enquiries/${enquiry.id}`, { method: "PATCH", body: JSON.stringify(body) }).catch(() => null);
    setBusy(null);
    if (!response?.ok) return toast.push(t("failed"), "danger");
    await load();
  }

  async function saveCustomer(enquiry: Enquiry) {
    setBusy(enquiry.id);
    const response = await api("/api/v1/customers", { method: "POST", body: JSON.stringify({ name: enquiry.name, phone: enquiry.phoneE164 }) }).catch(() => null);
    const payload = response ? await response.json().catch(() => null) : null;
    setBusy(null);
    if (!response?.ok) return toast.push(payload?.error?.message ?? t("failed"), "danger");
    toast.push(t("customerSaved", { name: enquiry.name }), "success");
    await change(enquiry, { customerId: payload.data.customer.id });
  }

  return (
    <div className="space-y-4" data-testid="enquiries">
      <p className="text-sm text-muted">{t("lead")}</p>
      <div className="flex gap-2" role="group" aria-label={t("title")}>
        {(["new", "handled"] as const).map((entry) => (
          <Button key={entry} type="button" size="sm" variant={status === entry ? "secondary" : "ghost"} aria-pressed={status === entry} onClick={() => setStatus(entry)}>
            {t(`tabs.${entry}`)}
            {entry === "new" && newCount > 0 ? <Badge tone="info">{newCount}</Badge> : null}
          </Button>
        ))}
      </div>
      {items === null ? null : items.length === 0 ? (
        <EmptyState title={t(`tabs.${status}`)} description={status === "new" ? t("emptyNew") : t("emptyHandled")} />
      ) : (
        <ul className="space-y-3">
          {items.map((enquiry) => {
            const reply = (enquiry.itemName ? t("replyText", { name: enquiry.name, item: enquiry.itemName }) : t("replyTextPlain", { name: enquiry.name })).trim();
            return (
              <li key={enquiry.id}>
                <Card className="space-y-3 p-4" data-testid="enquiry">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold">{enquiry.name}</p>
                      <p className="text-sm tabular-nums text-muted">{formatPhone(enquiry.phoneE164)}</p>
                    </div>
                    <p className="text-xs text-muted">{t("received", { when: formatWhen(enquiry.createdAt, locale, place.timezone) })}</p>
                  </div>
                  {enquiry.itemName ? <p className="text-sm font-medium">{t("about", { item: enquiry.itemName })}</p> : null}
                  {enquiry.comment ? <p className="whitespace-pre-line text-sm">{enquiry.comment}</p> : null}
                  <div className="space-y-0.5 text-xs text-muted">
                    {enquiry.location ? <p>{t("from", { location: enquiry.location })}</p> : null}
                    {enquiry.via ? <p>{t("cameFrom", { network: share.has(enquiry.via) ? share(enquiry.via) : enquiry.via })}</p> : null}
                    {enquiry.status === "handled" && enquiry.handledAt ? (
                      <p>{enquiry.handledByName ? t("handledBy", { name: enquiry.handledByName, when: formatWhen(enquiry.handledAt, locale, place.timezone) }) : t("handledByUnknown", { when: formatWhen(enquiry.handledAt, locale, place.timezone) })}</p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a href={`https://wa.me/${enquiry.phoneE164.replace(/\D/g, "")}?text=${encodeURIComponent(reply)}`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "primary", size: "sm" })}>
                      {t("reply")}
                    </a>
                    <a href={`tel:${enquiry.phoneE164}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                      {t("call")}
                    </a>
                    <Button type="button" size="sm" variant="outline" disabled={busy === enquiry.id} onClick={() => void change(enquiry, { status: enquiry.status === "new" ? "handled" : "new" })}>
                      {enquiry.status === "new" ? t("markHandled") : t("reopen")}
                    </Button>
                    {enquiry.customerId ? (
                      <span className="inline-flex h-9 items-center text-sm text-muted">{t("isCustomer")}</span>
                    ) : canSaveCustomer ? (
                      <Button type="button" size="sm" variant="ghost" disabled={busy === enquiry.id} onClick={() => void saveCustomer(enquiry)}>
                        {t("makeCustomer")}
                      </Button>
                    ) : null}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
