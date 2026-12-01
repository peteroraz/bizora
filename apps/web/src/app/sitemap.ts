import type { MetadataRoute } from "next";
import { loadSitemapEntries, siteOrigin } from "../lib/storefront";

/** Storefronts whose owners turned on "Show my storefront on Google", and their items (ADR-078). Nothing else. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = await siteOrigin();
  const storefronts = await loadSitemapEntries();
  return storefronts.flatMap((storefront) => [
    { url: `${origin}/${storefront.handle}`, lastModified: storefront.updatedAt, changeFrequency: "daily" as const },
    { url: `${origin}/${storefront.handle}/shop`, lastModified: storefront.updatedAt, changeFrequency: "daily" as const },
    ...storefront.items.map((item) => ({ url: `${origin}/${storefront.handle}/p/${item.slug}`, lastModified: item.updatedAt, changeFrequency: "weekly" as const })),
  ]);
}
