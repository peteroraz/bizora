"use client";

import { useTranslations } from "next-intl";
import { SecurityPanel } from "../../../components/security-panel";

/**
 * The person's account in My Books (ADR-125): how they sign in, the screen lock, their password, and where they are
 * signed in. The same panel as Settings › Security in the business app.
 */
export default function MeAccountPage() {
  const t = useTranslations("me.account");
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      <SecurityPanel returnTo="/me/account" />
    </div>
  );
}
