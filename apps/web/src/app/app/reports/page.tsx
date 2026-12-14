"use client";

import { Permission } from "@bizora/contracts";
import { PageHeader, Skeleton } from "@bizora/ui";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useEffect, useState } from "react";
import { RequireAccess } from "../../../components/require-access";
import { MoneyInOut } from "../../../components/reports/money-in-out";
import { OwnsAndOwes } from "../../../components/reports/owns-and-owes";
import { ProfitAndLoss } from "../../../components/reports/profit-and-loss";
import { PaidPlanOnly, WholeBusinessOnly, type Shop } from "../../../components/reports/shared";
import { StockValue } from "../../../components/reports/stock-value";
import { WhoOwes } from "../../../components/reports/who-owes";
import { api } from "../../../lib/api";

const TABS = ["profit", "owns", "money", "owed", "stock"] as const;
type Tab = (typeof TABS)[number];
type Access = { advanced: boolean; wholeBusiness: boolean; seeCost: boolean; seeSuppliers: boolean };

/**
 * Financial reports (ADR-100): profit and loss on every plan; what the business owns and owes, money in and out, how
 * long people have owed, and stock value on paid plans. All from the same books as the rest of Bukzora.
 */
function Reports() {
  const t = useTranslations("reports");
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const asked = search.get("tab");
  const tab: Tab = (TABS as readonly string[]).includes(asked ?? "") ? (asked as Tab) : "profit";
  const [access, setAccess] = useState<Access | null>(null);
  const [shops, setShops] = useState<Shop[]>([]);

  useEffect(() => {
    void api("/api/v1/reports/access")
      .then(async (response) => (response.ok ? setAccess(((await response.json()) as { data: Access }).data) : null))
      .catch(() => undefined);
    void api("/api/v1/branches")
      .then(async (response) => (response.ok ? ((await response.json()) as { data: { items?: { id: string; name: string; kind?: string }[] } }).data.items ?? [] : []))
      .then((items) => setShops(items.filter((item) => item.kind !== "warehouse").map(({ id, name }) => ({ id, name }))))
      .catch(() => undefined);
  }, []);

  const open = (next: Tab) => router.replace(`${pathname}?tab=${next}`, { scroll: false });
  const paid = (report: string, content: React.ReactNode) => (!access ? <Skeleton className="h-40" /> : access.advanced ? content : <PaidPlanOnly report={report} />);
  const whole = (content: React.ReactNode) => (access && !access.wholeBusiness ? <WholeBusinessOnly /> : content);

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} intro={t("lead")} />
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 print:hidden" role="tablist" aria-label={t("tabsLabel")}>
        {TABS.map((option) => (
          <button
            key={option}
            type="button"
            role="tab"
            aria-selected={tab === option}
            className={`min-h-11 shrink-0 rounded-control border px-4 text-sm font-medium ${tab === option ? "border-primary bg-primary text-primary-fg" : "border-border"}`}
            onClick={() => open(option)}
            data-testid={`report-tab-${option}`}
          >
            {t(`tabs.${option}`)}
            {access && !access.advanced && option !== "profit" ? <span className="ml-1 text-xs opacity-80">{t("paidMark")}</span> : null}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted print:hidden">{t(`about.${tab}`)}</p>
      {tab === "profit" ? <ProfitAndLoss shops={shops} wholeBusiness={access?.wholeBusiness ?? false} /> : null}
      {tab === "owns" ? paid("owns", whole(<OwnsAndOwes />)) : null}
      {tab === "money" ? paid("money", whole(<MoneyInOut />)) : null}
      {tab === "owed" ? paid("owed", <WhoOwes />) : null}
      {tab === "stock" ? paid("stock", <StockValue shops={shops} wholeBusiness={access?.wholeBusiness ?? false} seeCost={access?.seeCost ?? false} />) : null}
    </div>
  );
}

export default function ReportsPage() {
  return (
    <RequireAccess anyOf={[Permission.REPORTS_PROFIT_READ]}>
      <Suspense fallback={<Skeleton className="h-40" />}>
        <Reports />
      </Suspense>
    </RequireAccess>
  );
}
