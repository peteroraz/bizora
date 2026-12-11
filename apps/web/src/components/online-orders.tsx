"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { Permission, uuidv7, type OnlineOrder, type OnlineOrderStatus } from "@bizora/contracts";
import { Badge, Button, buttonVariants, Card, EmptyState, useToast } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatCurrency, formatPhone, formatWhen } from "../i18n/format";
import { can } from "../lib/access";
import { useAccess, usePlace } from "../lib/access-context";
import { api } from "../lib/api";
import { readCatalog } from "../lib/offline/catalog";
import { putHeld, type HeldSale } from "../lib/offline/held-sales";
import { asProduct } from "../lib/offline/typed-product";
import { refreshOfflineCatalog } from "../lib/stock-client";
import type { Line } from "./quick-sale-lines";

/**
 * Orders customers saved from the storefront before sending them on WhatsApp (ADR-092). Staff agree the items, prices
 * and payment with the customer in the chat, then tap Make the sale: the quick sale opens with the order's items and
 * the customer, and the usual steps follow (cashier, receipt on WhatsApp, store keeper). Orders no sale will come from
 * are closed.
 */
export function OnlineOrders() {
  const t = useTranslations("onlineOrders");
  const share = useTranslations("share");
  const access = useAccess();
  const place = usePlace();
  const locale = useFormatLocale();
  const toast = useToast();
  const [status, setStatus] = useState<OnlineOrderStatus>("open");
  const [items, setItems] = useState<OnlineOrder[] | null>(null);
  const [openCount, setOpenCount] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const canSell = can(access, Permission.SALES_CREATE);
  const findsCustomers = can(access, Permission.CUSTOMERS_READ, Permission.CUSTOMERS_LOOKUP);
  const addsCustomers = can(access, Permission.CUSTOMERS_MANAGE, Permission.CUSTOMERS_ADD);

  const load = useCallback(async () => {
    const response = await api(`/api/v1/online-orders?status=${status}`).catch(() => null);
    if (!response?.ok) {
      setItems([]);
      return;
    }
    const payload = (await response.json()).data;
    setItems(payload.items);
    setOpenCount(payload.openCount);
  }, [status]);

  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  async function change(order: OnlineOrder, next: "open" | "closed") {
    setBusy(order.id);
    const response = await api(`/api/v1/online-orders/${order.id}`, { method: "PATCH", body: JSON.stringify({ status: next }) }).catch(() => null);
    const payload = response ? await response.json().catch(() => null) : null;
    setBusy(null);
    if (!response?.ok) return toast.push(payload?.error?.message ?? t("failed"), "danger");
    await load();
  }

  /** The customer with this phone, else a new customer when this person may add one, else none. */
  async function customerFor(order: OnlineOrder): Promise<HeldSale["customer"]> {
    if (findsCustomers) {
      const response = await api(`/api/v1/customers?q=${encodeURIComponent(order.phoneE164)}`).catch(() => null);
      const found = response?.ok ? ((await response.json()).data.items as { id: string; name: string; phoneE164?: string | null; phoneLast4?: string | null }[]) : [];
      // The full list gives the phone; the cashier's counter lookup gives only its last 4 digits (ADR-016).
      const same = found.find((item) => item.phoneE164 === order.phoneE164 || (!item.phoneE164 && item.phoneLast4 && order.phoneE164.endsWith(item.phoneLast4))) ?? null;
      if (same) return { id: same.id, name: same.name };
    }
    if (!addsCustomers) return null;
    const response = await api("/api/v1/customers", { method: "POST", body: JSON.stringify({ name: order.name, phone: order.phoneE164 }) }).catch(() => null);
    if (!response?.ok) return null;
    const customer = (await response.json()).data.customer as { id: string; name: string };
    return { id: customer.id, name: customer.name };
  }

  /** Puts the order into the quick sale as a held sale (ADR-070) and opens it there. */
  async function makeSale(order: OnlineOrder) {
    const owner = access.owner;
    const branchId = access.branchId;
    if (!owner || !branchId) return toast.push(t("pickShop"), "danger");
    setBusy(order.id);
    try {
      const catalog = (await refreshOfflineCatalog(owner.tenantId, branchId)) ?? (await readCatalog(owner.tenantId, branchId).catch(() => null));
      const lines: Line[] = order.lines.map((line) => {
        const product = line.productId ? catalog?.products[line.productId] : undefined;
        return {
          key: uuidv7(),
          product: product ?? asProduct({ name: line.name, unit: line.unit, lastPriceMinor: line.priceMinor }),
          unit: product?.baseUnit ?? line.unit,
          quantity: String(line.quantity),
          price: "",
        };
      });
      const sale: HeldSale = {
        id: uuidv7(),
        name: `${order.code} ${order.name}`.slice(0, 60),
        heldAt: new Date().toISOString(),
        lines,
        customer: await customerFor(order),
        discount: "",
        mode: "cash",
        split: { cash: "", transfer: "", pos: "" },
        note: t("saleNote", { code: order.code }),
        dueDate: "",
        comment: "",
        chosenList: "",
        totalMinor: order.totalMinor ?? "0",
        currency: order.currency,
        onlineOrderId: order.id,
      };
      await putHeld(owner, branchId, sale);
      window.location.href = `/app/sales/new?held=${sale.id}`;
    } catch {
      setBusy(null);
      toast.push(t("failed"), "danger");
    }
  }

  return (
    <div className="space-y-4" data-testid="online-orders">
      <div className="flex gap-2" role="group" aria-label={t("title")}>
        {(["open", "sold", "closed"] as const).map((entry) => (
          <Button key={entry} type="button" size="sm" variant={status === entry ? "secondary" : "ghost"} aria-pressed={status === entry} onClick={() => setStatus(entry)}>
            {t(`tabs.${entry}`)}
            {entry === "open" && openCount > 0 ? <Badge tone="info">{openCount}</Badge> : null}
          </Button>
        ))}
      </div>
      {items === null ? null : items.length === 0 ? (
        <EmptyState title={t(`tabs.${status}`)} description={t(`empty.${status}`)} />
      ) : (
        <ul className="space-y-3">
          {items.map((order) => (
            <li key={order.id}>
              <Card className="space-y-3 p-4" data-testid="online-order">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {order.code} · {order.name}
                    </p>
                    <p className="text-sm tabular-nums text-muted">{formatPhone(order.phoneE164)}</p>
                  </div>
                  <div className="text-right text-xs text-muted">
                    <p>{t("received", { when: formatWhen(order.createdAt, locale, place.timezone) })}</p>
                    {order.old ? <Badge tone="warning">{t("old")}</Badge> : null}
                  </div>
                </div>
                <ul className="text-sm">
                  {order.lines.map((line) => (
                    <li key={line.listingId} className="flex justify-between gap-3 tabular-nums">
                      <span className="min-w-0">
                        {line.quantity} × {line.name}
                      </span>
                      <span className="text-muted">{line.priceMinor === null ? t("noPrice") : formatCurrency(BigInt(line.priceMinor) * BigInt(line.quantity), order.currency, locale)}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-sm font-medium">{order.totalMinor === null ? t("noTotal") : t("total", { total: formatCurrency(BigInt(order.totalMinor), order.currency, locale) })}</p>
                <div className="space-y-0.5 text-xs text-muted">
                  {order.via ? <p>{t("cameFrom", { network: share.has(order.via) ? share(order.via) : order.via })}</p> : null}
                  {order.status === "sold" ? <p>{t("soldAs", { number: order.saleNumber ?? "", name: order.handledByName ?? "" })}</p> : null}
                  {order.status === "closed" && order.handledAt ? <p>{t("closedBy", { name: order.handledByName ?? "", when: formatWhen(order.handledAt, locale, place.timezone) })}</p> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {order.status === "open" && canSell ? (
                    <Button type="button" size="sm" disabled={busy === order.id} onClick={() => void makeSale(order)} data-testid="make-sale">
                      {t("makeSale")}
                    </Button>
                  ) : null}
                  {order.status === "sold" && order.saleId ? (
                    <a href={`/app/sales/${order.saleId}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                      {t("openSale")}
                    </a>
                  ) : null}
                  <a
                    href={`https://wa.me/${order.phoneE164.replace(/\D/g, "")}?text=${encodeURIComponent(t("replyText", { name: order.name, code: order.code }))}`}
                    target="_blank"
                    rel="noreferrer"
                    className={buttonVariants({ variant: order.status === "open" && canSell ? "outline" : "primary", size: "sm" })}
                  >
                    {t("reply")}
                  </a>
                  <a href={`tel:${order.phoneE164}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    {t("call")}
                  </a>
                  {order.status === "open" ? (
                    <Button type="button" size="sm" variant="ghost" disabled={busy === order.id} onClick={() => void change(order, "closed")}>
                      {t("close")}
                    </Button>
                  ) : order.status === "closed" ? (
                    <Button type="button" size="sm" variant="ghost" disabled={busy === order.id} onClick={() => void change(order, "open")}>
                      {t("reopen")}
                    </Button>
                  ) : null}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
