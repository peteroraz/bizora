import { useMessages } from "next-intl";
import type { AlertTexts } from "./push";

/** The wording phone alerts use: the same as the notifications list (ADR-083). */
export function useAlertTexts(): AlertTexts {
  const messages = useMessages() as { notifications?: { kind?: Record<string, string>; someone?: string; alertFallback?: string } };
  const notifications = messages.notifications ?? {};
  return { kind: notifications.kind ?? {}, someone: notifications.someone ?? "", fallback: notifications.alertFallback ?? "" };
}
