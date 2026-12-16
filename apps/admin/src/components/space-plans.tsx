"use client";

import { SPACE_PLAN_LIMITS, SPACE_PLAN_MONTHS, amountText, parseAmount, type SpaceProduct } from "@bizora/contracts";
import { Badge, Button, Card, Checkbox, FormField, Input, Select, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useCan } from "@/components/admin-shell";
import { ReasonDialog } from "@/components/reason-dialog";
import { adminApi } from "@/lib/admin-api";
import { amount } from "@/lib/money";

type SpacePlan = {
  code: string;
  product: SpaceProduct;
  name: string;
  description: string | null;
  kind: "free" | "paid";
  isDefault: boolean;
  retired: boolean;
  limits: Record<string, number>;
  prices: { months: number; currency: string; priceMinor: string }[];
  chosenFor: number;
};
type Draft = { code: string; product: SpaceProduct; name: string; description: string; limits: Record<string, string>; isDefault: boolean; retired: boolean };

const CURRENCY = "NGN";
const PRODUCTS: SpaceProduct[] = ["my_books", "cooperatives"];

function draftOf(plan: SpacePlan | null, product: SpaceProduct): Draft {
  return {
    code: plan?.code ?? "",
    product: plan?.product ?? product,
    name: plan?.name ?? "",
    description: plan?.description ?? "",
    limits: Object.fromEntries(SPACE_PLAN_LIMITS[plan?.product ?? product].map((key) => [key, plan ? String(plan.limits[key] ?? 0) : ""])),
    isDefault: plan?.isDefault ?? false,
    retired: plan?.retired ?? false,
  };
}

function limitsOf(draft: Draft) {
  return Object.fromEntries(SPACE_PLAN_LIMITS[draft.product].map((key) => [key, Number(draft.limits[key] || 0)]));
}

function Fields({ draft, setDraft, isNew, plan }: { draft: Draft; setDraft: (next: Draft) => void; isNew: boolean; plan?: SpacePlan }) {
  const t = useTranslations("spacePlans");
  const prefix = isNew ? "new-space-plan" : `space-plan-${draft.code}`;
  return (
    <div className="space-y-3">
      {isNew ? (
        <>
          <FormField id={`${prefix}-product`} label={t("fields.product")}>
            <Select id={`${prefix}-product`} value={draft.product} onChange={(event) => setDraft(draftOf(null, event.target.value as SpaceProduct))}>
              {PRODUCTS.map((product) => (
                <option key={product} value={product}>
                  {t(`products.${product}`)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id={`${prefix}-code`} label={t("fields.code")} hint={t("fields.codeHint")}>
            <Input id={`${prefix}-code`} value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") })} required />
          </FormField>
        </>
      ) : null}
      <FormField id={`${prefix}-name`} label={t("fields.name")}>
        <Input id={`${prefix}-name`} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} required />
      </FormField>
      <FormField id={`${prefix}-description`} label={t("fields.description")}>
        <Input id={`${prefix}-description`} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        {SPACE_PLAN_LIMITS[draft.product].map((key) => (
          <FormField key={key} id={`${prefix}-${key}`} label={t(`limits.${key}`)}>
            <Input
              id={`${prefix}-${key}`}
              inputMode="numeric"
              pattern="[0-9]*"
              value={draft.limits[key] ?? ""}
              onChange={(event) => setDraft({ ...draft, limits: { ...draft.limits, [key]: event.target.value.replace(/\D/g, "") } })}
              required
            />
          </FormField>
        ))}
      </div>
      {!isNew && draft.product === "my_books" && !plan?.isDefault ? (
        <Checkbox id={`${prefix}-default`} label={t("fields.isDefault")} checked={draft.isDefault} onCheckedChange={(checked) => setDraft({ ...draft, isDefault: checked === true })} />
      ) : null}
      {!isNew && !plan?.isDefault ? (
        <Checkbox id={`${prefix}-retired`} label={t("fields.retired")} checked={draft.retired} onCheckedChange={(checked) => setDraft({ ...draft, retired: checked === true })} />
      ) : null}
    </div>
  );
}

function Edit({ plan, onSaved }: { plan: SpacePlan; onSaved: () => Promise<void> }) {
  const t = useTranslations("spacePlans");
  const [draft, setDraft] = useState<Draft>(() => draftOf(plan, plan.product));
  return (
    <ReasonDialog
      title={t("edit.title", { name: plan.name })}
      description={t("edit.description")}
      done={t("edit.done")}
      trigger={
        <Button size="sm" variant="secondary" data-testid={`edit-space-plan-${plan.code}`}>
          {t("edit.open")}
        </Button>
      }
      onConfirm={async (reason) => {
        await adminApi(`/space-plans/${plan.code}`, {
          method: "PATCH",
          body: { name: draft.name.trim(), ...(draft.description.trim() ? { description: draft.description.trim() } : {}), limits: limitsOf(draft), isDefault: draft.isDefault, retired: draft.retired, reason },
        });
        await onSaved();
      }}
    >
      <Fields draft={draft} setDraft={setDraft} isNew={false} plan={plan} />
    </ReasonDialog>
  );
}

function Prices({ plan, onSaved }: { plan: SpacePlan; onSaved: () => Promise<void> }) {
  const t = useTranslations("spacePlans");
  const months: readonly number[] = SPACE_PLAN_MONTHS[plan.product];
  const [typed, setTyped] = useState<Record<number, string>>(() =>
    Object.fromEntries(months.map((count) => {
      const price = plan.prices.find((row) => row.months === count);
      return [count, price ? amountText(BigInt(price.priceMinor), CURRENCY) : ""];
    })),
  );
  return (
    <ReasonDialog
      title={t("prices.title", { name: plan.name })}
      description={plan.product === "cooperatives" ? t("prices.groupsDescription") : t("prices.description")}
      done={t("prices.done")}
      trigger={
        <Button size="sm" variant="secondary" data-testid={`space-prices-${plan.code}`}>
          {t("prices.open")}
        </Button>
      }
      onConfirm={async (reason) => {
        const prices = months.flatMap((count) => {
          const minor = (typed[count] ?? "").trim() ? parseAmount(typed[count] ?? "", CURRENCY) : null;
          return minor !== null && minor > 0n ? [{ months: count, priceMinor: minor.toString() }] : [];
        });
        await adminApi(`/space-plans/${plan.code}/prices`, { method: "PUT", body: { currency: CURRENCY, prices, reason } });
        await onSaved();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {months.map((count) => (
          <FormField key={count} id={`space-price-${plan.code}-${count}`} label={t(count === 12 ? "prices.year" : "prices.month")} hint={t("prices.hint")}>
            <Input id={`space-price-${plan.code}-${count}`} inputMode="decimal" value={typed[count] ?? ""} onChange={(event) => setTyped({ ...typed, [count]: event.target.value })} />
          </FormField>
        ))}
      </div>
    </ReasonDialog>
  );
}

function Create({ product, onSaved }: { product: SpaceProduct; onSaved: () => Promise<void> }) {
  const t = useTranslations("spacePlans");
  const [draft, setDraft] = useState<Draft>(() => draftOf(null, product));
  return (
    <ReasonDialog
      title={t("create.title")}
      description={t("create.description")}
      done={t("create.done")}
      trigger={
        <Button variant="secondary" data-testid={`new-space-plan-${product}`}>
          {t("create.open")}
        </Button>
      }
      onConfirm={async (reason) => {
        await adminApi("/space-plans", {
          method: "POST",
          body: { code: draft.code, product: draft.product, name: draft.name.trim(), ...(draft.description.trim() ? { description: draft.description.trim() } : {}), kind: "paid", limits: limitsOf(draft), reason },
        });
        setDraft(draftOf(null, product));
        await onSaved();
      }}
    >
      <Fields draft={draft} setDraft={setDraft} isNew />
    </ReasonDialog>
  );
}

function limitLine(plan: SpacePlan, t: ReturnType<typeof useTranslations>) {
  return plan.product === "my_books"
    ? t("numbers.myBooks", { books: plan.limits.books ?? 0, scans: plan.limits.receipt_scans_per_day ?? 0, voice: plan.limits.voice_records_per_day ?? 0, records: plan.limits.records_per_day ?? 0 })
    : t("numbers.groups", { members: plan.limits.members ?? 0, collectors: plan.limits.collectors ?? 0, scans: plan.limits.receipt_scans_per_day ?? 0 });
}

/** ADR-108: plans for My Books (per person) and Cooperatives (per group, by number of members, priced by the year). */
export function SpacePlans() {
  const t = useTranslations("spacePlans");
  const canManage = useCan("plans.manage");
  const [items, setItems] = useState<SpacePlan[] | null>(null);
  const load = useCallback(async () => {
    setItems((await adminApi<{ items: SpacePlan[] }>("/space-plans")).items);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (items === null) return <Skeleton className="h-48" />;
  return (
    <div className="space-y-8">
      {PRODUCTS.map((product) => {
        const rows = items.filter((plan) => plan.product === product).sort((a, b) => (product === "cooperatives" ? (a.limits.members ?? 0) - (b.limits.members ?? 0) : a.name.localeCompare(b.name)));
        return (
          <section key={product} className="space-y-3" data-testid={`space-plans-${product}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-xl font-semibold">{t(`products.${product}`)}</h2>
                <p className="max-w-2xl text-sm text-muted">{t(`leads.${product}`)}</p>
              </div>
              {canManage ? <Create product={product} onSaved={load} /> : null}
            </div>
            <Card className="overflow-x-auto p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("columns.plan")}</TableHead>
                    <TableHead>{t("columns.numbers")}</TableHead>
                    <TableHead>{t("columns.prices")}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((plan) => (
                    <TableRow key={plan.code} data-testid={`space-plan-${plan.code}`}>
                      <TableCell>
                        <p className="font-medium">{plan.name}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Badge tone={plan.kind === "paid" ? "success" : "neutral"}>{t(`kinds.${plan.kind}`)}</Badge>
                          {plan.isDefault ? <Badge tone="neutral">{t("default")}</Badge> : null}
                          {plan.retired ? <Badge tone="warning">{t("retired")}</Badge> : null}
                        </div>
                        {plan.description ? <p className="mt-1 text-xs text-muted">{plan.description}</p> : null}
                        {plan.chosenFor > 0 ? <p className="mt-1 text-xs text-muted">{t("chosenFor", { count: plan.chosenFor })}</p> : null}
                      </TableCell>
                      <TableCell className="text-sm tabular-nums">{limitLine(plan, t)}</TableCell>
                      <TableCell className="text-sm tabular-nums">
                        {plan.kind !== "paid" ? (
                          t("free")
                        ) : plan.prices.length === 0 ? (
                          <span className="text-warning">{t("noPrices")}</span>
                        ) : (
                          plan.prices.map((price) => <p key={price.months}>{t(price.months === 12 ? "perYear" : "perMonth", { price: amount(price.priceMinor, price.currency) })}</p>)
                        )}
                      </TableCell>
                      <TableCell>
                        {canManage ? (
                          <div className="flex flex-wrap justify-end gap-2">
                            <Edit plan={plan} onSaved={load} />
                            {plan.kind === "paid" ? <Prices plan={plan} onSaved={load} /> : null}
                          </div>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </section>
        );
      })}
    </div>
  );
}
