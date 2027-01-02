import { themeColor } from "@bizora/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { formatDay } from "../../../i18n/format";
import { loadStorefront } from "../../../lib/storefront";

type Params = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { handle } = await params;
  const storefront = await loadStorefront(handle);
  if (!storefront) return { robots: { index: false, follow: false } };
  const t = await getTranslations("storefront.pay");
  // A page for the shop's own customers, reached from their WhatsApp message: never listed.
  return { title: t("pageTitle", { business: storefront.name }), robots: { index: false, follow: false } };
}

/**
 * ADR-142: where a customer checks the shop's account before paying. The link goes in the customer's first WhatsApp
 * message, so even if someone else holds the shop's WhatsApp line, the customer can see the one account the owner set
 * in Bukzora.
 */
export default async function StorefrontPayPage({ params }: Params) {
  const { handle } = await params;
  const storefront = await loadStorefront(handle);
  if (!storefront) notFound();
  const t = await getTranslations("storefront.pay");
  const locale = await getLocale();
  const color = storefront.color ?? themeColor;
  const account = storefront.paymentAccount;
  const business = storefront.name;
  return (
    <div className="min-h-screen bg-card text-fg" data-testid="storefront-pay">
      <div className="h-2" style={{ backgroundColor: color }} aria-hidden="true" />
      <main className="mx-auto max-w-md space-y-5 px-4 py-8">
        <a href={`/${storefront.handle}`} className="text-sm text-primary underline-offset-2 hover:underline">
          {t("back", { business })}
        </a>
        <h1 className="text-2xl font-semibold">{t("pageTitle", { business })}</h1>
        {account ? (
          <>
            <p>{t("pageLead", { business })}</p>
            <dl className="space-y-2 rounded-card border-2 p-4" style={{ borderColor: color }} data-testid="storefront-pay-account">
              <div>
                <dt className="text-xs text-muted">{t("bank")}</dt>
                <dd className="text-lg font-medium">{account.bankName}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{t("accountName")}</dt>
                <dd className="text-lg font-medium">{account.accountName}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{t("accountNumber")}</dt>
                <dd className="font-mono text-2xl font-semibold tracking-wide">{account.accountNumber}</dd>
              </div>
            </dl>
            <p className="rounded-card bg-warning-bg p-4 text-sm">{t("warning", { business })}</p>
            {account.changedOn ? <p className="text-sm text-muted">{t("changedOn", { day: formatDay(account.changedOn, locale) })}</p> : null}
            <p className="text-xs text-muted">{t("since", { day: formatDay(account.since, locale) })}</p>
          </>
        ) : (
          <p className="rounded-card bg-warning-bg p-4 text-sm" data-testid="storefront-pay-none">
            {t("none", { business })}
          </p>
        )}
        <p className="text-xs text-muted">{t("fromBukzora")}</p>
      </main>
    </div>
  );
}
