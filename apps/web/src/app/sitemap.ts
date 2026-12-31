import type { MetadataRoute } from "next";
import { GUIDES } from "../lib/guides";
import { loadSitemapEntries, siteOrigin } from "../lib/storefront";

/**
 * Bukzora's front page and policies (ADR-139), its public guides (ADR-099), and storefronts whose owners turned on "Show my storefront on Google", with their
 * items (ADR-078). Nothing else.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = await siteOrigin();
  const storefronts = await loadSitemapEntries();
  const site: MetadataRoute.Sitemap = [
    { url: `${origin}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${origin}/terms`, changeFrequency: "monthly", priority: 0.2 },
    { url: `${origin}/privacy`, changeFrequency: "monthly", priority: 0.2 },
  ];
  const guides: MetadataRoute.Sitemap = [
    { url: `${origin}/guide`, changeFrequency: "weekly" },
    { url: `${origin}/guide/manual`, changeFrequency: "weekly" },
    ...GUIDES.map((entry) => ({ url: `${origin}/guide/${entry.id}`, changeFrequency: "weekly" as const })),
  ];
  return [...site, ...guides, ...storefronts.flatMap((storefront) => [
    { url: `${origin}/${storefront.handle}`, lastModified: storefront.updatedAt, changeFrequency: "daily" as const },
    { url: `${origin}/${storefront.handle}/shop`, lastModified: storefront.updatedAt, changeFrequency: "daily" as const },
    ...storefront.items.map((item) => ({ url: `${origin}/${storefront.handle}/p/${item.slug}`, lastModified: item.updatedAt, changeFrequency: "weekly" as const })),
  ])];
}
