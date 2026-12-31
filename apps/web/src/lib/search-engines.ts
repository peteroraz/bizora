import type { PublicOnlineItem, PublicStorefront } from "@bizora/contracts";
import { currencyDigits } from "@bizora/contracts";

/**
 * Search engines (ADR-139). Only the real address is listed: the same pages also answer on Cloud Run's own run.app
 * addresses, and staging becomes a test copy once Bukzora has moved (ADR-138). Those are marked "noindex", so Google
 * never splits a page's ranking between copies or lists the wrong one.
 */
export function searchEnginesMayList(host: string | null, publicOrigin: string | undefined, moved: boolean): boolean {
  if (moved) return false;
  const origin = publicOrigin?.trim().replace(/\/+$/, "");
  if (!origin) return true;
  try {
    return new URL(origin).host.toLowerCase() === (host ?? "").toLowerCase();
  } catch {
    return true;
  }
}

/** Data for a <script type="application/ld+json">: "<" written as \u003c, so nothing a business typed can end the script. */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/** Minor units as a plain decimal for schema.org prices: 1500000n NGN → "15000.00". No JavaScript number. */
export function minorToDecimal(minor: bigint, currency: string): string {
  const digits = currencyDigits(currency);
  const negative = minor < 0n;
  const text = (negative ? -minor : minor).toString().padStart(digits + 1, "0");
  const whole = digits ? text.slice(0, -digits) : text;
  const fraction = digits ? `.${text.slice(-digits)}` : "";
  return `${negative ? "-" : ""}${whole}${fraction}`;
}

/** Bukzora itself, on the home page: who it is and the site. */
export function siteSchema(origin: string, description: string) {
  return [
    { "@context": "https://schema.org", "@type": "Organization", name: "Bukzora", url: `${origin}/`, logo: `${origin}/icon.svg`, description },
    { "@context": "https://schema.org", "@type": "WebSite", name: "Bukzora", url: `${origin}/`, description },
  ];
}

/** A storefront's welcome page: the shop, with only what it already shows the public. */
export function storeSchema(storefront: PublicStorefront, origin: string, description: string) {
  const url = `${origin}/${storefront.handle}`;
  return {
    "@context": "https://schema.org",
    "@type": "Store",
    name: storefront.name,
    url,
    description,
    ...(storefront.hasLogo ? { logo: `${origin}/api/v1/public/profiles/${storefront.handle}/logo`, image: `${origin}/api/v1/public/profiles/${storefront.handle}/logo` } : {}),
    ...(storefront.phone || storefront.whatsapp ? { telephone: storefront.phone ?? storefront.whatsapp } : {}),
    ...(storefront.address ? { address: storefront.address } : {}),
    currenciesAccepted: storefront.currency,
    hasOfferCatalog: { "@type": "OfferCatalog", name: storefront.name, url: `${url}/shop`, numberOfItems: storefront.items.length },
  };
}

const AVAILABILITY: Partial<Record<NonNullable<PublicOnlineItem["availability"]>, string>> = {
  in_stock: "https://schema.org/InStock",
  low: "https://schema.org/LimitedAvailability",
  out: "https://schema.org/OutOfStock",
};

/**
 * One item: a Product (or a Service), with its price and stock only when the page shows them. An item whose price is
 * hidden or on request has no offer price, so search results never show a price the shop didn't.
 */
export function itemSchema(storefront: PublicStorefront, item: PublicOnlineItem, origin: string, photoUrls: string[]) {
  const url = `${origin}/${storefront.handle}/p/${item.slug}`;
  const priced = item.priceMode === "price" && item.priceMinor !== null && /^\d+$/.test(item.priceMinor);
  const availability = item.availability ? AVAILABILITY[item.availability] : undefined;
  const seller = { "@type": "Organization", name: storefront.name, url: `${origin}/${storefront.handle}` };
  const offer = priced || availability ? { offers: { "@type": "Offer", url, priceCurrency: storefront.currency, ...(priced ? { price: minorToDecimal(BigInt(item.priceMinor!), storefront.currency) } : {}), ...(availability ? { availability } : {}), seller } } : {};
  if (item.kind === "service") {
    return { "@context": "https://schema.org", "@type": "Service", name: item.name, url, ...(item.description ? { description: item.description } : {}), ...(photoUrls.length ? { image: photoUrls } : {}), provider: seller, ...offer };
  }
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: item.name,
    url,
    ...(item.description ? { description: item.description } : {}),
    ...(item.category ? { category: item.category } : {}),
    ...(photoUrls.length ? { image: photoUrls } : {}),
    ...offer,
  };
}
