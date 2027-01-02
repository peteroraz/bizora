import type { PublicStorefront } from "@bizora/contracts";
import { getLocale, getTranslations } from "next-intl/server";
import { formatDay } from "../../i18n/format";
import { siteOrigin } from "../../lib/storefront";
import { PayGate, type OrderPay } from "./pay-gate";

/**
 * ADR-142: the storefront's guard against a taken-over WhatsApp line. Renders the gate that shows the shop's official
 * account before a chat opens, with the words in the customer's language. Nothing without an account set.
 */
export async function StorefrontPayGate({ storefront, color }: { storefront: PublicStorefront; color: string }) {
  const account = storefront.paymentAccount;
  if (!account) return null;
  const origin = await siteOrigin();
  const t = await getTranslations("storefront.pay");
  const locale = await getLocale();
  const business = storefront.name;
  return (
    <PayGate
      account={account}
      color={color}
      texts={{
        title: t("gateTitle"),
        lead: t("gateLead", { business }),
        bank: t("bank"),
        name: t("accountName"),
        number: t("accountNumber"),
        copy: t("copy"),
        copied: t("copied"),
        warning: t("warning", { business }),
        changed: account.changedOn ? t("changedOn", { day: formatDay(account.changedOn, locale) }) : null,
        continueLabel: t("continue"),
        cancel: t("cancel"),
        payLine: t("payLine", { link: `${origin}/${storefront.handle}/pay` }),
        hello: t("hello", { business }),
      }}
    />
  );
}

/** A link at the foot of storefront pages to the shop's payment page. */
export async function PayLink({ storefront }: { storefront: PublicStorefront }) {
  if (!storefront.paymentAccount) return null;
  const t = await getTranslations("storefront.pay");
  return (
    <a href={`/${storefront.handle}/pay`} className="block rounded-card border border-border p-4 text-sm hover:bg-sidebar" data-testid="pay-link">
      <span className="block font-medium">{t("linkTitle", { business: storefront.name })}</span>
      <span className="block text-muted">{t("linkLead")}</span>
    </a>
  );
}

/** What the order list shows and adds to its WhatsApp message (ADR-142): it opens WhatsApp itself, past the gate. */
export async function orderPay(storefront: PublicStorefront): Promise<OrderPay | null> {
  const account = storefront.paymentAccount;
  if (!account) return null;
  const t = await getTranslations("storefront.pay");
  return {
    account,
    title: t("orderTitle"),
    warning: t("orderWarning", { business: storefront.name }),
    payLine: t("payLine", { link: `${await siteOrigin()}/${storefront.handle}/pay` }),
  };
}
