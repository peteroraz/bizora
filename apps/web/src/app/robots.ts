import type { MetadataRoute } from "next";
import { movedTo } from "../lib/moved";
import { siteOrigin } from "../lib/storefront";

/**
 * Search engines may read public pages; each page says itself whether it may be listed (ADR-078). The app is private.
 * Once Bukzora has moved (ADR-138), the old address is a test copy: search engines read none of it (ADR-139).
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  if (movedTo(process.env.BUKZORA_MOVED_TO)) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/app", "/api", "/s/", "/r/", "/*/r/", "/*/s/", "/invite", "/shop", "/select-workspace", "/setup"] },
    sitemap: `${await siteOrigin()}/sitemap.xml`,
  };
}
