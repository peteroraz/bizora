"use client";

import { USER_FEATURES, type UserFeature } from "@bizora/contracts";
import { Badge, Button, FormField, Select, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useCan } from "@/components/admin-shell";
import { ReasonDialog } from "@/components/reason-dialog";
import { Section } from "@/components/section";
import { adminApi } from "@/lib/admin-api";
import { day } from "@/lib/format";

type PersonSpaces = {
  features: Record<UserFeature, boolean>;
  myBooksPlan: { code: string | null; name: string | null; chosen: boolean };
  spaces: { kind: "book" | "group"; name: string; status: string; role: string; joinedAt: string }[];
};
type PlanOption = { code: string; product: string; name: string; isDefault: boolean; retired: boolean };

/**
 * ADR-108: a person's pilot switches for My Books and Cooperatives, their My Books plan, and the names of their books
 * and groups. Never what is recorded in them.
 */
export function PersonSpaces({ userId }: { userId: string }) {
  const t = useTranslations("personSpaces");
  const canManage = useCan("limits.manage");
  const [data, setData] = useState<PersonSpaces | null>(null);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [planCode, setPlanCode] = useState("");

  const load = useCallback(async () => {
    const next = await adminApi<PersonSpaces>(`/people/${userId}/spaces`);
    setData(next);
    setPlanCode(next.myBooksPlan.chosen ? (next.myBooksPlan.code ?? "") : "");
  }, [userId]);

  useEffect(() => {
    void load();
    void adminApi<{ items: PlanOption[] }>("/space-plans").then((result) => setPlans(result.items.filter((plan) => plan.product === "my_books" && !plan.retired)));
  }, [load]);

  if (!data) return <Skeleton className="h-32 w-full" />;
  return (
    <Section title={t("title")}>
      <div className="space-y-5" data-testid="person-spaces">
        <p className="max-w-2xl text-sm text-muted">{t("lead")}</p>
        <div className="flex flex-wrap gap-3">
          {USER_FEATURES.map((feature) => (
            <div key={feature} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
              <span className="text-sm font-medium">{t(`features.${feature}`)}</span>
              <Badge tone={data.features[feature] ? "success" : "neutral"} data-testid={`feature-${feature}`}>
                {data.features[feature] ? t("on") : t("off")}
              </Badge>
              {canManage ? (
                <ReasonDialog
                  title={t(data.features[feature] ? "turnOff.title" : "turnOn.title", { feature: t(`features.${feature}`) })}
                  description={t(data.features[feature] ? "turnOff.description" : "turnOn.description")}
                  done={t(data.features[feature] ? "turnOff.done" : "turnOn.done")}
                  trigger={
                    <Button size="sm" variant="secondary" data-testid={`toggle-${feature}`}>
                      {data.features[feature] ? t("turnOff.open") : t("turnOn.open")}
                    </Button>
                  }
                  onConfirm={async (reason) => {
                    setData(await adminApi<PersonSpaces>(`/people/${userId}/features`, { method: "PUT", body: { feature, enabled: !data.features[feature], reason } }));
                  }}
                />
              ) : null}
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <p className="text-sm">
            {t("plan", { plan: data.myBooksPlan.name ?? t("noPlan") })}
            {data.myBooksPlan.chosen ? null : <span className="text-muted"> {t("defaultPlan")}</span>}
          </p>
          {canManage ? (
            <ReasonDialog
              title={t("changePlan.title")}
              description={t("changePlan.description")}
              done={t("changePlan.done")}
              trigger={
                <Button size="sm" variant="secondary" data-testid="change-my-books-plan">
                  {t("changePlan.open")}
                </Button>
              }
              onConfirm={async (reason) => {
                setData(await adminApi<PersonSpaces>(`/people/${userId}/my-books-plan`, { method: "PUT", body: { planCode: planCode || null, reason } }));
              }}
            >
              <FormField id="my-books-plan" label={t("changePlan.label")}>
                <Select id="my-books-plan" value={planCode} onChange={(event) => setPlanCode(event.target.value)}>
                  <option value="">{t("changePlan.default")}</option>
                  {plans.filter((plan) => !plan.isDefault).map((plan) => (
                    <option key={plan.code} value={plan.code}>
                      {plan.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            </ReasonDialog>
          ) : null}
        </div>

        {data.spaces.length === 0 ? (
          <p className="text-sm text-muted">{t("none")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.name")}</TableHead>
                <TableHead>{t("columns.kind")}</TableHead>
                <TableHead>{t("columns.role")}</TableHead>
                <TableHead>{t("columns.joined")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.spaces.map((space, index) => (
                <TableRow key={`${space.name}-${index}`}>
                  <TableCell className="font-medium">{space.name}</TableCell>
                  <TableCell>{t(`kinds.${space.kind}`)}</TableCell>
                  <TableCell>{space.role}</TableCell>
                  <TableCell>{day(space.joinedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </Section>
  );
}
