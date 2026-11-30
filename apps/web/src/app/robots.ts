import type { MetadataRoute } from "next";
import { siteOrigin } from "../lib/storefront";

/** Search engines may read public pages; each page says itself whether it may be listed (ADR-078). The app is private. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/app", "/api", "/s/", "/r/", "/*/r/", "/*/s/", "/invite", "/shop", "/select-workspace", "/setup"] },
    sitemap: `${await siteOrigin()}/sitemap.xml`,
  };
}
