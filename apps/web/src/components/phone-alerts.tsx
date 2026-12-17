"use client";

import { Button, Card } from "@bizora/ui";
import { BellRing } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { type AlertBase, type AlertState, alertState, refreshAlerts, turnOffAlerts, turnOnAlerts } from "../lib/push";
import { useAlertTexts } from "../lib/push-texts";

/** Turn phone alerts on or off for this phone (ADR-083). Hidden when alerts are not set up, and in Shop mode. */
export function PhoneAlerts({ base = "/api/v1/push" }: { base?: AlertBase } = {}) {
  const t = useTranslations("notifications.alerts");
  const texts = useAlertTexts();
  const [state, setState] = useState<AlertState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void alertState(base)
      .then((found) => {
        if (!live) return;
        setState(found);
        if (found === "on") void refreshAlerts(texts, base);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // Once per visit: the wording does not change while the page is open.
  }, []);

  if (state === null || state === "unsupported") return null;

  async function change(on: boolean) {
    setBusy(true);
    try {
      setState(on ? await turnOnAlerts(texts, base) : await turnOffAlerts(base));
    } catch {
      setState("off");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex items-start gap-3" data-testid="phone-alerts">
      <BellRing aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-medium">{t(`title.${state}`)}</p>
        <p className="text-sm text-muted">{t(`body.${state}`)}</p>
        {state === "off" ? (
          <Button size="sm" disabled={busy} onClick={() => void change(true)}>
            {t("turnOn")}
          </Button>
        ) : null}
        {state === "on" ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void change(false)}>
            {t("turnOff")}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
