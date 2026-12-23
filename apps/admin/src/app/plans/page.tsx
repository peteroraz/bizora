"use client";

import { ONLINE_HOME_PHOTO_MAX, PAID_FEATURES, PLAN_MONTHS, PRODUCT_PHOTO_MAX, amountText, parseAmount } from "@bizora/contracts";
import { Badge, Button, Card, Checkbox, FormField, Input, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useCan } from "@/components/admin-shell";
import { ReasonDialog } from "@/components/reason-dialog";
import { SpacePlans } from "@/components/space-plans";
import { adminApi } from "@/lib/admin-api";
import { amount } from "@/lib/money";

type Feature = (typeof PAID_FEATURES)[number];
type Plan = {
  code: string;
  name: string;
  kind: "free" | "paid" | "internal";
  description: string | null;
  retired: boolean;
  limits: { maxBranches: number; maxStaff: number; maxDevices: number; aiMonthlyCredits: number; productPhotos: number | null; homePhotos: number | null; onlineItems: number | null };
  features: Record<Feature, boolean>;
  prices: { months: number; currency: string; priceMinor: string }[];
  subscribers: number;
};
type Draft = {
  code: string;
  name: string;
  description: string;
  maxBranches: string;
  maxStaff: string;
  maxDevices: string;
  aiMonthlyCredits: string;
  productPhotos: string;
  homePhotos: string;
  onlineItems: string;
  features: Record<Feature, boolean>;
  retired: boolean;
};

const NUMBERS = ["maxBranches", "maxStaff", "maxDevices", "aiMonthlyCredits"] as const;
/** ADR-103: left empty, the plan has the most there is (5 photos a product, 6 welcome photos, every item online). */
const SHOW_NUMBERS = ["productPhotos", "homePhotos", "onlineItems"] as const;
const optional = (value: string) => (value.trim() === "" ? null : Number(value));
const CURRENCY = "NGN";

function draftOf(plan: Plan | null): Draft {
  return {
    code: plan?.code ?? "",
    name: plan?.name ?? "",
    description: plan?.description ?? "",
    maxBranches: String(plan?.limits.maxBranches ?? 1),
    maxStaff: String(plan?.limits.maxStaff ?? 1),
    maxDevices: String(plan?.limits.maxDevices ?? 1),
    aiMonthlyCredits: String(plan?.limits.aiMonthlyCredits ?? 0),
    productPhotos: plan?.limits.productPhotos == null ? "" : String(plan.limits.productPhotos),
    homePhotos: plan?.limits.homePhotos == null ? "" : String(plan.limits.homePhotos),
    onlineItems: plan?.limits.onlineItems == null ? "" : String(plan.limits.onlineItems),
    features: plan?.features ?? { ai: true, online: true, whatsapp_automation: true },
    retired: plan?.retired ?? false,
  };
}

function bodyOf(draft: Draft, reason: string) {
  return {
    name: draft.name.trim(),
    ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
    maxBranches: Number(draft.maxBranches),
    maxStaff: Number(draft.maxStaff),
    maxDevices: Number(draft.maxDevices),
    aiMonthlyCredits: Number(draft.aiMonthlyCredits),
    productPhotos: optional(draft.productPhotos),
    homePhotos: optional(draft.homePhotos),
    onlineItems: optional(draft.onlineItems),
    features: draft.features,
    retired: draft.retired,
    reason,
  };
}

function PlanFields({ draft, setDraft, isNew, kind }: { draft: Draft; setDraft: (next: Draft) => void; isNew: boolean; kind: Plan["kind"] }) {
  const t = useTranslations("plans");
  const prefix = isNew ? "new-plan" : `plan-${draft.code}`;
  return (
    <div className="space-y-3">
      {isNew ? (
        <FormField id={`${prefix}-code`} label={t("fields.code")} hint={t("fields.codeHint")}>
          <Input id={`${prefix}-code`} value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") })} required />
        </FormField>
      ) : null}
      <FormField id={`${prefix}-name`} label={t("fields.name")}>
        <Input id={`${prefix}-name`} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} required />
      </FormField>
      <FormField id={`${prefix}-description`} label={t("fields.description")}>
        <Input id={`${prefix}-description`} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        {NUMBERS.map((field) => (
          <FormField key={field} id={`${prefix}-${field}`} label={t(`fields.${field}`)}>
            <Input id={`${prefix}-${field}`} inputMode="numeric" pattern="[0-9]*" value={draft[field]} onChange={(event) => setDraft({ ...draft, [field]: event.target.value.replace(/\D/g, "") })} required />
          </FormField>
        ))}
        {SHOW_NUMBERS.map((field) => (
          <FormField key={field} id={`${prefix}-${field}`} label={t(`fields.${field}`)} hint={t(`fields.${field}Hint`)}>
            <Input id={`${prefix}-${field}`} inputMode="numeric" pattern="[0-9]*" value={draft[field]} onChange={(event) => setDraft({ ...draft, [field]: event.target.value.replace(/\D/g, "") })} />
          </FormField>
        ))}
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("fields.features")}</legend>
        {PAID_FEATURES.map((feature) => (
          <Checkbox
            key={feature}
            id={`${prefix}-feature-${feature}`}
            label={t(`features.${feature}`)}
            checked={draft.features[feature]}
            onCheckedChange={(checked) => setDraft({ ...draft, features: { ...draft.features, [feature]: checked === true } })}
          />
        ))}
      </fieldset>
      {kind === "paid" && !isNew ? (
        <Checkbox id={`${prefix}-retired`} label={t("fields.retired")} checked={draft.retired} onCheckedChange={(checked) => setDraft({ ...draft, retired: checked === true })} />
      ) : null}
    </div>
  );
}

function EditPlan({ plan, onSaved }: { plan: Plan; onSaved: () => Promise<void> }) {
  const t = useTranslations("plans");
  const [draft, setDraft] = useState<Draft>(() => draftOf(plan));
  return (
    <ReasonDialog
      title={t("edit.title", { name: plan.name })}
      description={plan.kind === "free" ? t("edit.freeDescription") : t("edit.description")}
      done={t("edit.done")}
      trigger={
        <Button size="sm" variant="secondary" data-testid={`edit-plan-${plan.code}`}>
          {t("edit.open")}
        </Button>
      }
      onConfirm={async (reason) => {
        await adminApi(`/plans/${plan.code}`, { method: "PATCH", body: bodyOf(draft, reason) });
        await onSaved();
      }}
    >
      <PlanFields draft={draft} setDraft={setDraft} isNew={false} kind={plan.kind} />
    </ReasonDialog>
  );
}

function PlanPrices({ plan, onSaved }: { plan: Plan; onSaved: () => Promise<void> }) {
  const t = useTranslations("plans");
  const [typed, setTyped] = useState<Record<number, string>>(() =>
    Object.fromEntries(PLAN_MONTHS.map((months) => {
      const price = plan.prices.find((row) => row.months === months);
      return [months, price ? amountText(BigInt(price.priceMinor), CURRENCY) : ""];
    })),
  );
  return (
    <ReasonDialog
      title={t("prices.title", { name: plan.name })}
      description={t("prices.description")}
      done={t("prices.done")}
      trigger={
        <Button size="sm" variant="secondary" data-testid={`prices-${plan.code}`}>
          {t("prices.open")}
        </Button>
      }
      onConfirm={async (reason) => {
        const prices = PLAN_MONTHS.flatMap((months) => {
          const minor = (typed[months] ?? "").trim() ? parseAmount(typed[months] ?? "", CURRENCY) : null;
          return minor !== null && minor > 0n ? [{ months, priceMinor: minor.toString() }] : [];
        });
        await adminApi(`/plans/${plan.code}/prices`, { method: "PUT", body: { currency: CURRENCY, prices, reason } });
        await onSaved();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {PLAN_MONTHS.map((months) => (
          <FormField key={months} id={`price-${plan.code}-${months}`} label={t("prices.months", { count: months })} hint={t("prices.hint")}>
            <Input id={`price-${plan.code}-${months}`} inputMode="decimal" value={typed[months] ?? ""} onChange={(event) => setTyped({ ...typed, [months]: event.target.value })} />
          </FormField>
        ))}
      </div>
    </ReasonDialog>
  );
}

function NewPlan({ onSaved }: { onSaved: () => Promise<void> }) {
  const t = useTranslations("plans");
  const [draft, setDraft] = useState<Draft>(() => draftOf(null));
  return (
    <ReasonDialog
      title={t("create.title")}
      description={t("create.description")}
      done={t("create.done")}
      trigger={<Button data-testid="new-plan">{t("create.open")}</Button>}
      onConfirm={async (reason) => {
        await adminApi("/plans", { method: "POST", body: { code: draft.code, ...bodyOf(draft, reason) } });
        setDraft(draftOf(null));
        await onSaved();
      }}
    >
      <PlanFields draft={draft} setDraft={setDraft} isNew kind="paid" />
    </ReasonDialog>
  );
}

/** Plans Bukzora sells (ADR-087): numbers, paid features and prices. Changes apply to new periods; paid periods keep what was sold. */
export default function PlansPage() {
  const t = useTranslations("plans");
  const canManage = useCan("plans.manage");
  const [items, setItems] = useState<Plan[] | null>(null);

  const load = useCallback(async () => {
    setItems((await adminApi<{ items: Plan[] }>("/plans")).items);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6" data-testid="plans-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">{t("title")}</h1>
          <p className="max-w-2xl text-sm text-muted">{t("lead")}</p>
        </div>
        {canManage ? <NewPlan onSaved={load} /> : null}
      </div>
      {items === null ? (
        <Skeleton className="h-48" />
      ) : (
        <Card className="overflow-x-auto p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.plan")}</TableHead>
                <TableHead>{t("columns.numbers")}</TableHead>
                <TableHead>{t("columns.features")}</TableHead>
                <TableHead>{t("columns.prices")}</TableHead>
                <TableHead className="text-right">{t("columns.businesses")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((plan) => (
                <TableRow key={plan.code} data-testid={`plan-${plan.code}`}>
                  <TableCell>
                    <p className="font-medium">{plan.name}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Badge tone={plan.kind === "paid" ? "success" : "neutral"}>{t(`kinds.${plan.kind}`)}</Badge>
                      {plan.retired ? <Badge tone="warning">{t("retired")}</Badge> : null}
                    </div>
                    {plan.description ? <p className="mt-1 text-xs text-muted">{plan.description}</p> : null}
                  </TableCell>
                  <TableCell className="text-sm tabular-nums">
                    {t("numbers", { shops: plan.limits.maxBranches, staff: plan.limits.maxStaff, phones: plan.limits.maxDevices, credits: plan.limits.aiMonthlyCredits })}
                    <div className="text-muted">
                      {t("showNumbers", {
                        photos: plan.limits.productPhotos ?? PRODUCT_PHOTO_MAX,
                        welcome: plan.limits.homePhotos ?? ONLINE_HOME_PHOTO_MAX,
                        items: plan.limits.onlineItems === null ? t("allItems") : String(plan.limits.onlineItems),
                      })}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm">
                    {PAID_FEATURES.filter((feature) => plan.features[feature]).map((feature) => t(`features.${feature}`)).join(", ") || t("noFeatures")}
                  </TableCell>
                  <TableCell className="text-sm tabular-nums">
                    {plan.kind !== "paid"
                      ? t("notSold")
                      : plan.prices.length === 0
                        ? <span className="text-warning">{t("noPrices")}</span>
                        : plan.prices.map((price) => <p key={price.months}>{t("priceLine", { count: price.months, price: amount(price.priceMinor, price.currency) })}</p>)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{plan.subscribers}</TableCell>
                  <TableCell>
                    {canManage && plan.kind !== "internal" ? (
                      <div className="flex flex-wrap justify-end gap-2">
                        <EditPlan plan={plan} onSaved={load} />
                        {plan.kind === "paid" ? <PlanPrices plan={plan} onSaved={load} /> : null}
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      <SpacePlans />
    </div>
  );
}
