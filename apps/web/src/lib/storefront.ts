import type { PublicOnlineItem, PublicStorefront } from "@bizora/contracts";
import { headers } from "next/headers";

/** A business's Bukzora Online storefront (ADR-078), loaded on the server by its link name. */
const origin = process.env.API_ORIGIN ?? "http://localhost:3001";
const HANDLE = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){2,39}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function loadStorefront(handle: string): Promise<PublicStorefront | null> {
  if (!HANDLE.test(handle)) return null;
  const response = await fetch(`${origin}/api/v1/public/storefronts/${handle}`, { next: { revalidate: 60 } }).catch(() => null);
  if (!response?.ok) return null;
  return ((await response.json()) as { data: { storefront: PublicStorefront } }).data.storefront;
}

export async function loadStorefrontItem(handle: string, slug: string): Promise<{ storefront: PublicStorefront; item: PublicOnlineItem } | null> {
  if (!HANDLE.test(handle) || !SLUG.test(slug) || slug.length > 80) return null;
  const response = await fetch(`${origin}/api/v1/public/storefronts/${handle}/items/${slug}`, { next: { revalidate: 60 } }).catch(() => null);
  if (!response?.ok) return null;
  return ((await response.json()) as { data: { storefront: PublicStorefront; item: PublicOnlineItem } }).data;
}

/** Storefronts whose owners turned on "Show my storefront on Google". Read fresh: crawlers ask rarely, and a switch turned off should leave the sitemap at once. */
export async function loadSitemapEntries(): Promise<{ handle: string; updatedAt: string; items: { slug: string; updatedAt: string }[] }[]> {
  const response = await fetch(`${origin}/api/v1/public/storefronts/_sitemap`, { cache: "no-store" }).catch(() => null);
  if (!response?.ok) return [];
  return ((await response.json()) as { data: { storefronts: { handle: string; updatedAt: string; items: { slug: string; updatedAt: string }[] }[] } }).data.storefronts;
}

/** The address a photo is served from. Its version is part of it, so a changed photo has a new address. */
export function photoSrc(handle: string, photo: { id: string; v: string }) {
  return `/api/v1/public/storefronts/${handle}/photos/${photo.id}?v=${photo.v}`;
}

/** A welcome-page photo's address (ADR-079), with its version. */
export function homePhotoSrc(handle: string, photo: { id: string; v: string }) {
  return `/api/v1/public/storefronts/${handle}/home-photos/${photo.id}?v=${photo.v}`;
}

/** A photo as a data address, for pictures drawn on the server (share cards). JPEG and PNG only. */
export async function loadPhotoDataUrl(handle: string, photo: { id: string; v: string } | undefined): Promise<string | null> {
  if (!photo) return null;
  const response = await fetch(`${origin}${photoSrc(handle, photo)}`, { next: { revalidate: 3600 } }).catch(() => null);
  if (!response?.ok) return null;
  const type = response.headers.get("content-type") ?? "";
  if (type !== "image/png" && type !== "image/jpeg") return null;
  return `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`;
}

/**
 * The site's own address, for links people share and for search engines. Set PUBLIC_WEB_ORIGIN on servers (Terraform
 * does), so a forged X-Forwarded-Host header cannot put another site's address in links or the sitemap. Without it
 * (on a developer's machine), the request's own Host is used.
 */
export async function siteOrigin() {
  const configured = process.env.PUBLIC_WEB_ORIGIN?.replace(/\/+$/, "");
  if (configured && /^https?:\/\/[^/]+$/.test(configured)) return configured;
  const host = (await headers()).get("host") ?? "localhost:3000";
  return `${/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http" : "https"}://${host}`;
}
