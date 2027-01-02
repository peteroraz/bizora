/** What an email is for, so logs and audit can say so without the content (ADR-042). */
export type EmailKind = "verify_email" | "password_reset" | "password_changed" | "invitation" | "receipt" | "support_access" | "plan_offer" | "plan_reminder" | "staff_alert" | "payment_account";

export type OutboundEmail = {
  to: string;
  subject: string;
  html: string;
  text: string;
  kind?: EmailKind;
  correlationId?: string;
};

/** What the provider said: its id for the message, when it gives one (ADR-086). */
export type EmailSent = { providerId?: string; logged?: boolean } | void;

export interface EmailPort {
  send(message: OutboundEmail): Promise<EmailSent>;
}

/** "ngozi@shop.ng" → "n***@shop.ng": enough to tell messages apart in logs, not enough to harvest addresses. */
export function maskEmail(address: string) {
  const [name = "", domain = ""] = address.split("@");
  return `${name.slice(0, 1)}***@${domain}`;
}

/** Links in emails carry one-time tokens; they are never written to logs. */
export function hideTokens(text: string) {
  return text.replace(/([?&](?:token|code)=)[^\s&"'<>]+/gi, "$1[hidden]").replace(/(\/r\/)[A-Za-z0-9_-]{20,64}/g, "$1[hidden]");
}
