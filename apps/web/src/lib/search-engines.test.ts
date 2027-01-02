import type { PublicOnlineItem, PublicStorefront } from "@bizora/contracts";
import { describe, expect, it } from "vitest";
import { itemSchema, jsonLd, minorToDecimal, searchEnginesMayList, storeSchema } from "./search-engines";

const store: PublicStorefront = {
  paymentAccount: null,
  handle: "vigotech",
  name: "VIGOTECH",
  about: null,
  headline: "Phones and accessories",
  phone: "+2348012345678",
  whatsapp: null,
  address: "Kaduna market",
  hours: null,
  color: null,
  hasLogo: true,
  currency: "NGN",
  showOnGoogle: true,
  homePhotos: [],
  today: "2026-12-31",
  items: [],
};
const item = (over: Partial<PublicOnlineItem> = {}): PublicOnlineItem => ({
  slug: "iphone-cable",
  name: "iPhone cable",
  kind: "product",
  description: "1 metre",
  category: "Cables",
  priceMinor: "350000",
  priceMode: "price",
  unit: null,
  availability: "in_stock",
  photos: [],
  featured: false,
  isNew: false,
  promo: null,
  promoEnds: null,
  ...over,
});
const origin = "https://bukzora.baseportals.app";

describe("Search engines (ADR-139)", () => {
  it("lists only the real address: not run.app, not the old address after the move", () => {
    expect(searchEnginesMayList("bukzora.baseportals.app", "https://bukzora.baseportals.app", false)).toBe(true);
    expect(searchEnginesMayList("BUKZORA.baseportals.app", "https://bukzora.baseportals.app/", false)).toBe(true);
    expect(searchEnginesMayList("bizora-web-52689839021.europe-west1.run.app", "https://bukzora.baseportals.app", false)).toBe(false);
    expect(searchEnginesMayList("bizora-staging.baseportals.app", "https://bizora-staging.baseportals.app", true)).toBe(false);
    expect(searchEnginesMayList("localhost:3000", undefined, false)).toBe(true);
    expect(searchEnginesMayList("localhost:3000", "", false)).toBe(true);
  });

  it("writes prices as plain decimals without JavaScript numbers", () => {
    expect(minorToDecimal(350000n, "NGN")).toBe("3500.00");
    expect(minorToDecimal(5n, "NGN")).toBe("0.05");
    expect(minorToDecimal(0n, "NGN")).toBe("0.00");
    expect(minorToDecimal(1500n, "XOF")).toBe("1500");
    expect(minorToDecimal(123456789012345678901n, "NGN")).toBe("1234567890123456789.01");
  });

  it("keeps what a business typed from ending the script", () => {
    expect(jsonLd({ name: "</script><script>alert(1)</script>" })).not.toContain("</script>");
    expect(JSON.parse(jsonLd({ name: "a<b" }))).toEqual({ name: "a<b" });
  });

  it("describes the shop with only what its page shows", () => {
    const schema = storeSchema(store, origin, "Phones and accessories");
    expect(schema).toMatchObject({ "@type": "Store", name: "VIGOTECH", url: `${origin}/vigotech`, telephone: "+2348012345678", address: "Kaduna market", currenciesAccepted: "NGN" });
    expect(storeSchema({ ...store, phone: null, address: null, hasLogo: false }, origin, "x")).not.toHaveProperty("telephone");
  });

  it("gives an item's price and stock only when the page shows them", () => {
    expect(itemSchema(store, item(), origin, [`${origin}/p.jpg`])).toMatchObject({
      "@type": "Product",
      name: "iPhone cable",
      image: [`${origin}/p.jpg`],
      offers: { "@type": "Offer", price: "3500.00", priceCurrency: "NGN", availability: "https://schema.org/InStock" },
    });
    const onRequest = itemSchema(store, item({ priceMode: "request", priceMinor: null, availability: "contact" }), origin, []) as Record<string, unknown>;
    expect(onRequest).not.toHaveProperty("offers");
    const hidden = itemSchema(store, item({ priceMode: "hidden", priceMinor: "350000", availability: "out" }), origin, []) as { offers: Record<string, unknown> };
    expect(hidden.offers).not.toHaveProperty("price");
    expect(hidden.offers.availability).toBe("https://schema.org/OutOfStock");
    expect(itemSchema(store, item({ kind: "service" }), origin, [])).toMatchObject({ "@type": "Service", provider: { name: "VIGOTECH" } });
  });
});
