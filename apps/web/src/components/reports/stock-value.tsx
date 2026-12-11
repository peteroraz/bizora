"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { Card } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "../../i18n/format";
import { api } from "../../lib/api";
import { useUnitName } from "../stock-quantity";
import { ReportActions, ShopPicker, type Shop } from "./shared";

type Value = {
  today: string;
  currency: string;
  branchName: string | null;
  costMinor: string;
  sellingMinor: string;
  marginMinor: string;
  products: number;
  withoutCost: number;
  withoutPrice: number;
  items: { id: string; name: string; unit: string; quantity: string; costMinor: string; sellingMinor: string; hasPrice: boolean }[];
};

const quantityText = (thousandths: string) => {
  const value = BigInt(thousandths);
  const whole = value / 1000n;
  const part = value % 1000n;
  return part === 0n ? whole.toString() : `${whole}.${part.toString().padStart(3, "0").replace(/0+$/, "")}`;
};

/** Stock value (ADR-100): what is on the shelves, at cost and at the selling price, for one shop or all. */
export function StockValue({ shops, wholeBusiness, seeCost }: { shops: Shop[]; wholeBusiness: boolean; seeCost: boolean }) {
  const t = useTranslations("reports");
  const s = useTranslations("reports.stock");
  const locale = useFormatLocale();
  const unitName = useUnitName();
  const [shop, setShop] = useState("");
  const [value, setValue] = useState<Value | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (nextShop: string) => {
    setFailed(false);
    const response = await api(`/api/v1/reports/stock-value${nextShop ? `?branchId=${nextShop}` : ""}`).catch(() => null);
    if (!response?.ok) return setFailed(true);
    setValue(((await response.json()) as { data: Value }).data);
  }, []);

  useEffect(() => {
    if (seeCost) void load("");
  }, [load, seeCost]);

  if (!seeCost) return <p className="rounded-card border border-border p-4 text-sm text-muted">{s("noCostAccess")}</p>;
  const money = (minor: string) => (value ? formatCurrency(BigInt(minor), value.currency, locale) : "");

  return (
    <div className="space-y-4" data-testid="report-stock">
      {wholeBusiness ? (
        <ShopPicker
          shops={shops}
          value={shop}
          onChange={(next) => {
            setShop(next);
            void load(next);
          }}
        />
      ) : null}
      {failed ? (
        <p className="text-sm text-danger" role="alert">
          {t("failed")}
        </p>
      ) : null}
      {value ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card>
              <p className="text-sm text-muted">{s("atCost")}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums" data-testid="stock-cost">
                {money(value.costMinor)}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-muted">{s("atPrice")}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{money(value.sellingMinor)}</p>
            </Card>
            <Card>
              <p className="text-sm text-muted">{s("margin")}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{money(value.marginMinor)}</p>
              <p className="text-xs text-muted">{s("marginHint")}</p>
            </Card>
          </div>
          {value.withoutCost > 0 || value.withoutPrice > 0 ? (
            <p className="rounded-control border border-warning bg-warning/10 p-3 text-sm" role="note">
              {value.withoutCost > 0 ? `${s("withoutCost", { count: value.withoutCost })} ` : ""}
              {value.withoutPrice > 0 ? s("withoutPrice", { count: value.withoutPrice }) : ""}
            </p>
          ) : null}
          <Card className="overflow-x-auto">
            <h2 className="text-lg font-semibold">{s("title", { place: value.branchName ?? s("allShops") })}</h2>
            {value.items.length === 0 ? (
              <p className="mt-2 text-sm text-muted">{s("empty")}</p>
            ) : (
              <table className="mt-2 w-full min-w-[30rem] text-sm">
                <thead className="text-xs text-muted">
                  <tr>
                    <th className="py-1 text-left font-medium">{s("product")}</th>
                    <th className="py-1 text-right font-medium">{s("quantity")}</th>
                    <th className="py-1 text-right font-medium">{s("atCost")}</th>
                    <th className="py-1 text-right font-medium">{s("atPrice")}</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {value.items.map((item) => (
                    <tr key={item.id} className="border-t border-border">
                      <td className="py-1.5">
                        <Link href={`/app/stock/${item.id}`} className="text-primary underline-offset-2 hover:underline">
                          {item.name}
                        </Link>
                      </td>
                      <td className="py-1.5 text-right">{`${quantityText(item.quantity)} ${unitName(item.unit, Number(BigInt(item.quantity) / 1000n) === 1 ? 1 : 2)}`}</td>
                      <td className={`py-1.5 text-right ${item.costMinor === "0" ? "text-warning" : ""}`}>{item.costMinor === "0" ? s("noCost") : money(item.costMinor)}</td>
                      <td className="py-1.5 text-right">{item.hasPrice ? money(item.sellingMinor) : s("noPrice")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <ReportActions csvPath={`/api/v1/reports/stock-value.csv${shop ? `?branchId=${shop}` : ""}`} fileName={`bizora-stock-value-${value.today}.csv`} />
        </>
      ) : null}
    </div>
  );
}
