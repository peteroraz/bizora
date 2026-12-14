"use client";

import { Badge, Button } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { adminApi } from "@/lib/admin-api";
import { useCan } from "@/lib/admin-context";
import { when } from "@/lib/format";
import { ReasonDialog } from "./reason-dialog";
import { Section } from "./section";

type Storefront = {
  handle: string | null;
  exists: boolean;
  published: boolean;
  businessName: string | null;
  items: number;
  takenDown: { at: string; reason: string | null } | null;
};

/**
 * The business's Bukzora Online storefront (ADR-078). Support takes it offline when it breaks the rules, with a
 * reason the owner sees; the business keeps selling. Only support can put it back.
 */
export function StorefrontPanel({ tenantId }: { tenantId: string }) {
  const t = useTranslations("storefront");
  const canTakeDown = useCan("storefront.take_down");
  const [state, setState] = useState<Storefront | null>(null);

  const load = useCallback(async () => {
    setState((await adminApi<{ storefront: Storefront }>(`/businesses/${tenantId}/storefront`)).storefront);
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!state) return null;
  const tone = state.takenDown ? "danger" : state.published ? "success" : "neutral";
  const label = state.takenDown ? t("takenDown") : state.published ? t("live") : state.exists ? t("offline") : t("none");
  return (
    <Section title={t("title")}>
      <div className="flex flex-wrap items-center justify-between gap-3" data-testid="storefront-state">
        <div className="space-y-1">
          <Badge tone={tone}>{label}</Badge>
          {state.exists ? (
            <p className="text-sm text-muted">
              {t("line", { business: state.businessName ?? "", items: state.items, link: state.handle ? `/${state.handle}` : t("noLink") })}
            </p>
          ) : null}
          {state.takenDown ? <p className="text-sm text-muted">{t("takenDownLine", { reason: state.takenDown.reason ?? "", since: when(state.takenDown.at) })}</p> : null}
        </div>
        {state.exists && !state.takenDown && canTakeDown ? (
          <ReasonDialog
            title={t("takeDownTitle")}
            description={t("takeDownDescription")}
            done={t("takeDownDone")}
            danger
            trigger={<Button variant="danger">{t("takeDown")}</Button>}
            onConfirm={async (reason) => {
              await adminApi(`/businesses/${tenantId}/storefront/take-down`, { method: "POST", body: { reason } });
              await load();
            }}
          />
        ) : null}
        {state.takenDown && canTakeDown ? (
          <ReasonDialog
            title={t("restoreTitle")}
            description={t("restoreDescription")}
            done={t("restoreDone")}
            trigger={<Button variant="secondary">{t("restore")}</Button>}
            onConfirm={async (reason) => {
              await adminApi(`/businesses/${tenantId}/storefront/restore`, { method: "POST", body: { reason } });
              await load();
            }}
          />
        ) : null}
      </div>
    </Section>
  );
}
