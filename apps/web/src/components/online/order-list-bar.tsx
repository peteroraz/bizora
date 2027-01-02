"use client";

import { useTranslations } from "next-intl";
import { lazy, Suspense, useState } from "react";
import type { OrderPay } from "./pay-gate";
import { useOrderList } from "./order-list-store";

const OrderListSheet = lazy(() => import("./order-list-sheet"));

/**
 * The bar at the bottom of a storefront once the customer has items on their list (ADR-079). Otherwise the page's
 * own WhatsApp and Call buttons show; `fallback` is that bar.
 */
export function OrderListBar({ handle, business, whatsapp, currency, link, color, fallback, pay = null }: { handle: string; business: string; whatsapp: string; currency: string; link: string; color: string; fallback?: React.ReactNode; pay?: OrderPay | null }) {
  const t = useTranslations("storefront.list");
  const list = useOrderList(handle);
  const [open, setOpen] = useState(false);
  if (list.count === 0) return <>{fallback}</>;
  return (
    <>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 p-3 backdrop-blur" data-testid="order-list-bar">
        <div className="mx-auto flex max-w-3xl items-center gap-3">
          <p className="flex-1 text-sm font-medium">{t("count", { count: list.count })}</p>
          <button type="button" className="flex h-12 items-center justify-center rounded-control px-5 font-semibold text-white" style={{ backgroundColor: color }} onClick={() => setOpen(true)}>
            {t("open")}
          </button>
        </div>
      </div>
      {open ? (
        <Suspense fallback={null}>
          <OrderListSheet handle={handle} business={business} whatsapp={whatsapp} currency={currency} link={link} color={color} pay={pay} onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
