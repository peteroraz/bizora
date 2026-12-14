import type { OnlineAvailability, OnlineAvailabilityMode, OnlinePriceMode } from "@bizora/contracts";

export type OwnerListing = {
  id: string;
  productId: string | null;
  savedItemId: string | null;
  slug: string;
  name: string;
  kind: "product" | "service" | "item";
  category: string | null;
  description: string | null;
  priceMinor: string | null;
  priceMode: OnlinePriceMode;
  availabilityMode: OnlineAvailabilityMode;
  availability: OnlineAvailability | null;
  unit: string | null;
  featured: boolean;
  newUntil: string | null;
  promoText: string | null;
  promoFrom: string | null;
  promoTo: string | null;
  position: number;
  archived: boolean;
  /** Still sold, but past the plan's number of items online (ADR-103): not on the storefront until there is room. */
  hiddenByPlan?: boolean;
  photo: { id: string; v: string } | null;
  warnings: ("no_price" | "no_photo" | "archived")[];
  isNew: boolean;
  promoActive: boolean;
};

export type OnlineOverview = {
  name: string;
  handle: string | null;
  suspended: boolean;
  currency: string;
  live: boolean;
  /** False when the plan does not include Bukzora Online (ADR-087): the storefront stays offline. */
  planIncludesOnline?: boolean;
  /** What the plan shows (ADR-103): items online at a time (null: all), welcome photos and photos a product. */
  showLimits?: { plan: string; onlineItems: number | null; homePhotos: number; productPhotos: number };
  otherBusinessOnline: boolean;
  settings: {
    published: boolean;
    headline: string | null;
    whatsappE164: string | null;
    hoursText: string | null;
    showPhone: boolean;
    showOnGoogle: boolean;
    showPrices: boolean;
    publishedAt: string | null;
    takenDown: { at: string; reason: string | null } | null;
  };
  listings: OwnerListing[];
  homePhotos: { id: string; v: string }[];
};

export async function failure(response: Response | null, fallback: string) {
  const payload = response ? await response.json().catch(() => null) : null;
  return (payload?.error?.fieldErrors?.[0]?.message ?? payload?.error?.message ?? fallback) as string;
}
