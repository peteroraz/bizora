import { Inject, Injectable } from "@nestjs/common";
import { meterTenant } from "../../common/meter.js";
import type { PublicOnlineItem, PublicStorefront } from "@bizora/contracts";
import { handleSchema } from "@bizora/contracts";
import { and, asc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { localDate } from "../../common/zoned-day.js";
import type { AppDatabase } from "../../db/database.js";
import { businesses, catalogItems, onlineHomePhotos, onlineListings, onlineSettings, organizations, productPhotos, products, savedItems } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { BrandingService } from "../branding/branding.service.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { homePhotoList } from "./online-home-photos.service.js";
import { availabilityOf, listedItems, shownOnline } from "./online.service.js";
import { PaymentAccountService } from "./payment-account.service.js";

const notFound = () => new ApiError("NOT_FOUND", "This page is not available.", 404);

/**
 * Bukzora Online for the public (ADR-078). No sign-in. Every answer is built here from an allow-list of fields, never
 * from the internal product data, so a cost, a stock count, a supplier or a customer cannot reach a storefront.
 * A storefront shows only while it is published, not taken down by Bukzora support, and the business not suspended.
 */
@Injectable()
export class OnlinePublicService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(BrandingService) private readonly branding: BrandingService,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
    @Inject(PaymentAccountService) private readonly paymentAccounts: PaymentAccountService,
  ) {}

  async storefront(handle: string): Promise<PublicStorefront> {
    const live = await this.live(handle);
    const profile = await this.branding.publicProfile(live.handle);
    const items = await listedItems(this.db, live.tenantId, live.businessId);
    // ADR-103: only what the plan shows: the first items in the owner's order, and the first photos of each.
    const limits = await this.entitlements.showLimits(live.tenantId);
    const visible = shownOnline(items, limits.onlineItems);
    const photos = await this.photosFor(live.tenantId, visible.flatMap((item) => (item.listing.productId && item.kind !== "service" ? [item.listing.productId] : [])), limits.productPhotos);
    const today = localDate(new Date(), live.timezone);
    return {
      handle: live.handle,
      // ADR-142: the one account the owner set in Bukzora, shown before WhatsApp opens.
      paymentAccount: await this.paymentAccounts.publicAccount(this.db, live.tenantId, live.businessId, live.timezone),
      name: profile.name,
      about: profile.about,
      headline: live.settings.headline,
      // The phone of the business that is online, or else the company's.
      phone: live.settings.showPhone ? (live.businessPhone ?? profile.phone) : null,
      whatsapp: live.settings.whatsappE164 ?? (live.settings.showPhone ? (live.businessPhone ?? profile.phone) : null),
      address: profile.address,
      hours: live.settings.hoursText,
      color: profile.color,
      hasLogo: profile.hasLogo,
      currency: live.currency,
      showOnGoogle: live.settings.showOnGoogle,
      homePhotos: (await homePhotoList(this.db, live.tenantId, live.businessId)).slice(0, limits.homePhotos),
      today,
      items: visible.map((item): PublicOnlineItem => {
        const promoActive = Boolean(item.listing.promoText && (!item.listing.promoFrom || item.listing.promoFrom <= today) && (!item.listing.promoTo || item.listing.promoTo >= today));
        // ADR-079: with prices switched off for the storefront, every price shows as "Ask for price".
        const priced = live.settings.showPrices && item.listing.priceMode === "price" && item.priceMinor !== null;
        return {
          slug: item.listing.slug,
          name: item.name,
          kind: item.kind,
          description: item.listing.description,
          category: item.category,
          priceMinor: priced ? (item.priceMinor as bigint).toString() : null,
          // No price on record shows as "Request price", not as an empty price.
          priceMode: priced ? "price" : item.listing.priceMode === "hidden" ? "hidden" : "request",
          unit: item.unit,
          availability: availabilityOf(item, item.quantity),
          photos: item.listing.productId ? (photos.get(item.listing.productId) ?? []) : [],
          featured: item.listing.featured,
          isNew: Boolean(item.listing.newUntil && item.listing.newUntil >= today),
          promo: promoActive ? item.listing.promoText : null,
          promoEnds: promoActive ? item.listing.promoTo : null,
        };
      }),
    };
  }

  /**
   * ADR-092: what a customer may order from a live storefront, by link, with the price the storefront shows (or none).
   * Orders are priced from here, never from what the customer's phone sends.
   */
  async orderable(handle: string) {
    const live = await this.live(handle);
    // Only what the storefront shows can be ordered (ADR-103).
    const items = shownOnline(await listedItems(this.db, live.tenantId, live.businessId), (await this.entitlements.showLimits(live.tenantId)).onlineItems);
    return {
      tenantId: live.tenantId,
      businessId: live.businessId,
      country: live.country.trim(),
      currency: live.currency.trim(),
      items: new Map(
        items.map((item) => {
          const priced = live.settings.showPrices && item.listing.priceMode === "price" && item.priceMinor !== null;
          return [
            item.listing.slug,
            { listingId: item.listing.id, productId: item.listing.productId, savedItemId: item.listing.savedItemId, name: item.name, unit: item.unit ?? "piece", priceMinor: priced ? (item.priceMinor as bigint) : null },
          ] as const;
        }),
      ),
    };
  }

  async item(handle: string, slug: string) {
    const storefront = await this.storefront(handle);
    const item = storefront.items.find((entry) => entry.slug === slug);
    if (!item) throw new ApiError("NOT_FOUND", "This item is no longer available.", 404);
    return { storefront: { ...storefront, items: [] }, item };
  }

  /**
   * A photo of a listed product on a live storefront, and nothing else: not of a product no longer sold, nor of a
   * service (the storefront shows no photos for services).
   */
  async photo(handle: string, photoId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(photoId)) throw notFound();
    const live = await this.live(handle);
    const [row] = await this.db
      .select({ data: productPhotos.data, contentType: productPhotos.contentType, sha256: productPhotos.sha256, productId: productPhotos.productId, position: productPhotos.position })
      .from(productPhotos)
      .innerJoin(onlineListings, and(eq(onlineListings.tenantId, productPhotos.tenantId), eq(onlineListings.productId, productPhotos.productId)))
      .innerJoin(products, and(eq(products.tenantId, productPhotos.tenantId), eq(products.id, productPhotos.productId)))
      .leftJoin(catalogItems, and(eq(catalogItems.tenantId, products.tenantId), eq(catalogItems.id, products.catalogItemId)))
      .where(
        and(
          eq(productPhotos.tenantId, live.tenantId),
          eq(productPhotos.id, photoId),
          eq(onlineListings.businessId, live.businessId),
          isNull(products.archivedAt),
          or(isNull(catalogItems.itemType), ne(catalogItems.itemType, "service")),
        ),
      )
      .limit(1);
    if (!row) throw notFound();
    // ADR-103: a photo past the plan's number, or of an item the storefront does not show, is not served.
    const limits = await this.entitlements.showLimits(live.tenantId);
    if (row.position >= limits.productPhotos) throw notFound();
    const shown = shownOnline(await listedItems(this.db, live.tenantId, live.businessId), limits.onlineItems);
    if (!shown.some((item) => item.listing.productId === row.productId)) throw notFound();
    return { data: row.data, contentType: row.contentType, sha256: row.sha256 };
  }

  /** A welcome-page photo of a live storefront (ADR-079). */
  async homePhoto(handle: string, photoId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(photoId)) throw notFound();
    const live = await this.live(handle);
    const [row] = await this.db
      .select({ data: onlineHomePhotos.data, contentType: onlineHomePhotos.contentType })
      .from(onlineHomePhotos)
      .where(and(eq(onlineHomePhotos.tenantId, live.tenantId), eq(onlineHomePhotos.businessId, live.businessId), eq(onlineHomePhotos.id, photoId)))
      .limit(1);
    if (!row) throw notFound();
    // ADR-103: only the welcome photos the plan shows.
    const shown = (await homePhotoList(this.db, live.tenantId, live.businessId)).slice(0, (await this.entitlements.showLimits(live.tenantId)).homePhotos);
    if (!shown.some((photo) => photo.id === photoId)) throw notFound();
    return row;
  }

  /** Storefronts whose owners chose to be on Google, for the sitemap (ADR-078). */
  async forSearchEngines() {
    const rows = await this.db
      .select({ handle: organizations.handle, tenantId: onlineSettings.tenantId, businessId: onlineSettings.businessId, updatedAt: onlineSettings.updatedAt })
      .from(onlineSettings)
      .innerJoin(organizations, eq(organizations.id, onlineSettings.tenantId))
      .where(and(eq(onlineSettings.published, true), eq(onlineSettings.showOnGoogle, true), isNull(onlineSettings.takenDownAt), eq(organizations.bizoraHold, "none")))
      .limit(5000);
    const listings = rows.length
      ? await this.db
          .select({ tenantId: onlineListings.tenantId, businessId: onlineListings.businessId, slug: onlineListings.slug, updatedAt: onlineListings.updatedAt })
          .from(onlineListings)
          // Items no longer sold have no page, so they stay out of the sitemap.
          .leftJoin(products, and(eq(products.tenantId, onlineListings.tenantId), eq(products.id, onlineListings.productId)))
          .leftJoin(savedItems, and(eq(savedItems.tenantId, onlineListings.tenantId), eq(savedItems.id, onlineListings.savedItemId)))
          .where(and(inArray(onlineListings.tenantId, rows.map((row) => row.tenantId)), isNull(products.archivedAt), isNull(savedItems.archivedAt)))
          .orderBy(asc(onlineListings.position), asc(onlineListings.createdAt))
      : [];
    // ADR-103: only the items each storefront shows on its plan, in the owner's order.
    const withItems = rows.filter((row) => listings.some((listing) => listing.tenantId === row.tenantId));
    const limits = new Map(await Promise.all(withItems.map(async (row) => [row.tenantId, (await this.entitlements.showLimits(row.tenantId)).onlineItems] as const)));
    return rows.map((row) => {
      const mine = listings.filter((listing) => listing.tenantId === row.tenantId && listing.businessId === row.businessId);
      const limit = limits.get(row.tenantId) ?? null;
      return {
        handle: row.handle,
        updatedAt: row.updatedAt.toISOString(),
        items: (limit === null ? mine : mine.slice(0, limit)).map((listing) => ({ slug: listing.slug, updatedAt: listing.updatedAt.toISOString() })),
      };
    });
  }

  private async live(handle: string) {
    const parsed = handleSchema.safeParse(handle);
    if (!parsed.success) throw notFound();
    const [row] = await this.db
      .select({ tenantId: organizations.id, handle: organizations.handle, settings: onlineSettings, timezone: businesses.timezone, currency: businesses.baseCurrencyCode, businessPhone: businesses.phoneE164, country: businesses.countryCode })
      .from(organizations)
      .innerJoin(onlineSettings, eq(onlineSettings.tenantId, organizations.id))
      .innerJoin(businesses, and(eq(businesses.tenantId, onlineSettings.tenantId), eq(businesses.id, onlineSettings.businessId)))
      .where(and(eq(organizations.handle, parsed.data), eq(organizations.bizoraHold, "none"), eq(onlineSettings.published, true), isNull(onlineSettings.takenDownAt)))
      .limit(1);
    if (!row) throw notFound();
    // A plan without Bukzora Online keeps the storefront closed, like an unpublished one (ADR-087).
    if (!(await this.entitlements.hasFeature(row.tenantId, "online"))) throw notFound();
    // ADR-093: storefront visits are counted for the business whose page it is.
    meterTenant(row.tenantId);
    return { ...row, businessId: row.settings.businessId };
  }

  private async photosFor(tenantId: string, productIds: string[], perProduct: number) {
    const map = new Map<string, { id: string; v: string }[]>();
    if (productIds.length === 0) return map;
    const rows = await this.db
      .select({ id: productPhotos.id, productId: productPhotos.productId, sha256: productPhotos.sha256 })
      .from(productPhotos)
      .where(and(eq(productPhotos.tenantId, tenantId), inArray(productPhotos.productId, productIds)))
      .orderBy(asc(productPhotos.position));
    for (const row of rows) {
      const list = map.get(row.productId) ?? [];
      if (list.length < perProduct) map.set(row.productId, [...list, { id: row.id, v: row.sha256.slice(0, 12) }]);
    }
    return map;
  }
}
