import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WelcomeView } from "../../components/online/welcome-view";
import { JsonLd } from "../../components/json-ld";
import { ShopHeading } from "../../components/shop-heading";
import { loadProfile } from "../../lib/public-profile";
import { storeSchema } from "../../lib/search-engines";
import { loadStorefront, siteOrigin } from "../../lib/storefront";

type Params = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { handle } = await params;
  const storefront = await loadStorefront(handle);
  if (storefront) {
    const description = storefront.headline ?? storefront.about ?? (await getTranslations("profile"))("defaultAbout", { business: storefront.name });
    return {
      title: storefront.name,
      description,
      // Listed by search engines only when the owner turned on "Show my storefront on Google" (ADR-078).
      robots: storefront.showOnGoogle ? { index: true, follow: true } : { index: false, follow: false },
      alternates: { canonical: `/${storefront.handle}` },
      openGraph: { title: storefront.name, description, siteName: storefront.name, type: "website", url: `/${storefront.handle}` },
    };
  }
  const profile = await loadProfile(handle);
  if (!profile) return { robots: { index: false, follow: false } };
  const description = profile.about ?? (await getTranslations("profile"))("defaultAbout", { business: profile.name });
  return {
    title: profile.name,
    description,
    // Pages are reached by the links a business shares; they are not listed in search engines.
    robots: { index: false, follow: false },
    openGraph: { title: profile.name, description, siteName: profile.name, type: "profile" },
  };
}

/**
 * A business's own page (ADR-024): who they are and how to reach them. Every receipt and statement links here.
 * When the business is on Bukzora Online, the same address shows its storefront's welcome page instead (ADR-078,
 * ADR-079); the goods and services are at /<handle>/shop.
 */
export default async function BusinessProfilePage({ params }: Params) {
  const { handle } = await params;
  const storefront = await loadStorefront(handle);
  if (storefront) {
    const origin = await siteOrigin();
    const description = storefront.headline ?? storefront.about ?? (await getTranslations("profile"))("defaultAbout", { business: storefront.name });
    return (
      <>
        {/* ADR-139: the shop described for search engines, only when the owner lets Google list it. */}
        {storefront.showOnGoogle ? <JsonLd data={storeSchema(storefront, origin, description)} /> : null}
        <WelcomeView storefront={storefront} url={`${origin}/${storefront.handle}`} />
      </>
    );
  }
  const profile = await loadProfile(handle);
  if (!profile) notFound();
  const t = await getTranslations("profile");
  return (
    <main className="mx-auto max-w-md space-y-6 p-6" data-testid="business-profile">
      <ShopHeading name={profile.name} address={profile.address} phone={profile.phone} logoSrc={profile.hasLogo ? `/api/v1/public/profiles/${profile.handle}/logo` : null} color={profile.color} />
      {profile.about ? <p className="whitespace-pre-line text-base">{profile.about}</p> : null}
      <p className="text-sm text-muted">{t("note", { business: profile.name })}</p>
      <p className="text-xs text-muted">
        {t("footer")}{" "}
        <a href="/" className="text-primary">
          {t("footerLink")}
        </a>
      </p>
    </main>
  );
}
