import { getTranslations } from "next-intl/server";

/**
 * The line every storefront ends with (ADR-079): how to get a page like this. It opens Bukzora's sign-up, marked as
 * coming from a storefront. Plain text and a link: no tracking.
 */
export async function StorefrontFooter() {
  const t = await getTranslations("storefront");
  return (
    <div className="rounded-card border border-border p-4">
      <p className="text-sm font-medium">{t("madeWith")}</p>
      <p className="mt-1 text-sm text-muted">{t("madeWithLead")}</p>
      <a href="/register?from=storefront" className="mt-3 inline-flex h-10 items-center rounded-control border border-border px-4 text-sm font-medium hover:bg-sidebar">
        {t("madeWithAction")}
      </a>
    </div>
  );
}
