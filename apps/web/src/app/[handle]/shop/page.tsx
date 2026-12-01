import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { StorefrontView } from "../../../components/online/storefront-view";
import { loadStorefront, siteOrigin } from "../../../lib/storefront";

type Params = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { handle } = await params;
  const storefront = await loadStorefront(handle);
  if (!storefront) return { robots: { index: false, follow: false } };
  const t = await getTranslations("storefront");
  const title = t("goodsPageTitle", { business: storefront.name });
  const description = storefront.headline ?? storefront.about ?? title;
  return {
    title,
    description,
    robots: storefront.showOnGoogle ? { index: true, follow: true } : { index: false, follow: false },
    alternates: { canonical: `/${storefront.handle}/shop` },
    openGraph: { title, description, siteName: storefront.name, type: "website", url: `/${storefront.handle}/shop` },
  };
}

/** A storefront's goods and services (ADR-079), reached from the welcome page's big button. */
export default async function StorefrontShopPage({ params }: Params) {
  const { handle } = await params;
  const storefront = await loadStorefront(handle);
  if (!storefront) notFound();
  return <StorefrontView storefront={storefront} url={`${await siteOrigin()}/${storefront.handle}`} />;
}
