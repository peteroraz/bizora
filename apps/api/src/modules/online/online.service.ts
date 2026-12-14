import { Inject, Injectable } from "@nestjs/common";
import {
  onlineAddAllSchema,
  onlineListingCreateSchema,
  onlineListingUpdateSchema,
  onlineSettingsSchema,
  onlineSlug,
  type OnlineAvailability,
  type ONLINE_ADD_ALL_KINDS,
  type OnlineAvailabilityMode,
  type OnlinePriceMode,
} from "@bizora/contracts";
import { and, asc, eq, ilike, inArray, isNull, ne, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { TenantContext } from "../../common/tenant-context.js";
import { localDate } from "../../common/zoned-day.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { branches, catalogItems, onlineListings, onlineSettings, organizations, productPhotos, products, savedItems, stockBalances } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { requireBusiness, type BusinessRow } from "../inventory/inventory-scope.js";
import { homePhotoList } from "./online-home-photos.service.js";

type ListingRow = typeof onlineListings.$inferSelect;
type SettingsRow = typeof onlineSettings.$inferSelect;

/** An item as stored behind a listing, read with only the fields Bukzora Online may use. Never cost or supplier. */
export type ListedItem = {
  listing: ListingRow;
  name: string;
  kind: "product" | "service" | "item";
  priceMinor: bigint | null;
  unit: string | null;
  category: string | null;
  countsStock: boolean;
  lowStockLevel: bigint | null;
  archived: boolean;
};

type OnlineAddAllKind = (typeof ONLINE_ADD_ALL_KINDS)[number];
/** The most "Add all" adds at once (ADR-079). */
const ADD_ALL_MAX = 2000;

/** Below this many units (in thousandths), stock shows as "Low" when the product has no low-stock level of its own. */
const DEFAULT_LOW = 3000n;

/** Words for availability, from stock that is never shown as a number (ADR-078). */
export function availabilityOf(item: Pick<ListedItem, "kind" | "countsStock" | "lowStockLevel"> & { listing: { availabilityMode: OnlineAvailabilityMode } }, quantity: bigint | undefined): OnlineAvailability | null {
  if (item.kind === "service") return null;
  if (item.listing.availabilityMode === "contact" || !item.countsStock) return "contact";
  const onHand = quantity ?? 0n;
  if (onHand <= 0n) return "out";
  return onHand <= (item.lowStockLevel ?? DEFAULT_LOW) ? "low" : "in_stock";
}

/**
 * The items a storefront shows (ADR-103): those still sold, in the owner's order, up to the plan's limit (null: all).
 * The rest stay listed and show again on a plan with room for them.
 */
export function shownOnline<T extends { archived: boolean }>(items: T[], limit: number | null): T[] {
  const sold = items.filter((item) => !item.archived);
  return limit === null ? sold : sold.slice(0, limit);
}

/** The items behind a business's listings, with each one's stock on hand across its open shops. */
export async function listedItems(db: DbExecutor, tenantId: string, businessId: string) {
  const listings = await db
    .select()
    .from(onlineListings)
    .where(and(eq(onlineListings.tenantId, tenantId), eq(onlineListings.businessId, businessId)))
    .orderBy(asc(onlineListings.position), asc(onlineListings.createdAt));
  const productIds = listings.flatMap((row) => (row.productId ? [row.productId] : []));
  const savedIds = listings.flatMap((row) => (row.savedItemId ? [row.savedItemId] : []));
  const productRows = productIds.length
    ? await db
        .select({
          id: products.id,
          name: products.name,
          priceMinor: products.priceMinor,
          baseUnit: products.baseUnit,
          category: products.category,
          trackStock: products.trackStock,
          lowStockLevel: products.lowStockLevel,
          archivedAt: products.archivedAt,
          itemType: catalogItems.itemType,
        })
        .from(products)
        .leftJoin(catalogItems, and(eq(catalogItems.tenantId, products.tenantId), eq(catalogItems.id, products.catalogItemId)))
        .where(and(eq(products.tenantId, tenantId), inArray(products.id, productIds)))
    : [];
  const savedRows = savedIds.length
    ? await db
        .select({ id: savedItems.id, name: savedItems.name, lastPriceMinor: savedItems.lastPriceMinor, unit: savedItems.unit, archivedAt: savedItems.archivedAt, productId: savedItems.productId })
        .from(savedItems)
        .where(and(eq(savedItems.tenantId, tenantId), inArray(savedItems.id, savedIds)))
    : [];
  const stock = productIds.length
    ? await db
        .select({ productId: stockBalances.productId, quantity: sql<string>`sum(${stockBalances.quantity})::text` })
        .from(stockBalances)
        .innerJoin(branches, and(eq(branches.tenantId, stockBalances.tenantId), eq(branches.id, stockBalances.branchId)))
        .where(and(eq(stockBalances.tenantId, tenantId), eq(branches.businessId, businessId), isNull(branches.closedAt), inArray(stockBalances.productId, productIds)))
        .groupBy(stockBalances.productId)
    : [];
  const onHand = new Map(stock.map((row) => [row.productId, BigInt(row.quantity ?? "0")]));
  const items: (ListedItem & { quantity: bigint | undefined })[] = [];
  for (const listing of listings) {
    if (listing.productId) {
      const product = productRows.find((row) => row.id === listing.productId);
      if (!product) continue;
      const service = product.itemType === "service";
      items.push({
        listing,
        name: product.name,
        kind: service ? "service" : "product",
        priceMinor: product.priceMinor,
        unit: service ? null : product.baseUnit,
        category: listing.category ?? product.category,
        countsStock: !service && product.trackStock && (product.itemType ?? "physical") === "physical",
        lowStockLevel: product.lowStockLevel,
        archived: Boolean(product.archivedAt),
        quantity: onHand.get(product.id),
      });
    } else {
      const saved = savedRows.find((row) => row.id === listing.savedItemId);
      if (!saved) continue;
      items.push({
        listing,
        name: saved.name,
        kind: "item",
        priceMinor: saved.lastPriceMinor,
        unit: saved.unit,
        category: listing.category,
        countsStock: false,
        lowStockLevel: null,
        archived: Boolean(saved.archivedAt),
        quantity: undefined,
      });
    }
  }
  return items;
}

/** The first photo id and version of each product, for the owner's list. */
async function firstPhotos(db: DbExecutor, tenantId: string, productIds: string[]) {
  if (productIds.length === 0) return new Map<string, { id: string; v: string }>();
  const rows = await db
    .select({ id: productPhotos.id, productId: productPhotos.productId, sha256: productPhotos.sha256, position: productPhotos.position })
    .from(productPhotos)
    .where(and(eq(productPhotos.tenantId, tenantId), inArray(productPhotos.productId, productIds)))
    .orderBy(asc(productPhotos.position));
  const map = new Map<string, { id: string; v: string }>();
  for (const row of rows) if (!map.has(row.productId)) map.set(row.productId, { id: row.id, v: row.sha256.slice(0, 12) });
  return map;
}

/**
 * Bukzora Online for the owner (ADR-078): the storefront switch, its details, and which items show and how. Every
 * change is audited. Only people with online.manage reach these.
 */
@Injectable()
export class OnlineService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
  ) {}

  /**
   * How many more items can show online on the plan in force (ADR-103). Counted under the business's "add" lock, so two
   * phones cannot both add the last one. The plan is read before the transaction starts.
   */
  private async roomOnline(executor: DbExecutor, tenantId: string, businessId: string, limits: Awaited<ReturnType<EntitlementService["showLimits"]>>) {
    if (limits.onlineItems === null) return { limits, room: Number.POSITIVE_INFINITY };
    const shown = (await listedItems(executor, tenantId, businessId)).filter((item) => !item.archived).length;
    return { limits, room: Math.max(0, limits.onlineItems - shown) };
  }

  private fullOnline(plan: string, limit: number) {
    return new ApiError("PLAN_LIMIT", `Your ${plan} plan shows ${limit} items online at a time. Remove one, or upgrade to show more.`, 402, [{ field: "max_online_items", message: String(limit) }]);
  }

  async overview(tenant: TenantContext) {
    const business = await requireBusiness(this.db, tenant);
    const planIncludesOnline = await this.entitlements.hasFeature(tenant.tenantId, "online");
    const [org] = await this.db.select({ name: organizations.name, handle: organizations.handle, hold: organizations.bizoraHold }).from(organizations).where(eq(organizations.id, tenant.tenantId)).limit(1);
    const settings = await this.settingsFor(this.db, tenant.tenantId, business.id);
    const [otherOnline] = await this.db
      .select({ businessId: onlineSettings.businessId })
      .from(onlineSettings)
      .where(and(eq(onlineSettings.tenantId, tenant.tenantId), ne(onlineSettings.businessId, business.id), eq(onlineSettings.published, true)))
      .limit(1);
    const items = await listedItems(this.db, tenant.tenantId, business.id);
    const photos = await firstPhotos(this.db, tenant.tenantId, items.flatMap((item) => (item.listing.productId ? [item.listing.productId] : [])));
    const today = localDate(new Date(), business.timezone);
    const limits = await this.entitlements.showLimits(tenant.tenantId);
    const shown = new Set(shownOnline(items, limits.onlineItems).map((item) => item.listing.id));
    return {
      name: org?.name ?? business.name,
      handle: org?.handle ?? null,
      suspended: org?.hold === "suspended",
      currency: business.baseCurrencyCode,
      settings: this.presentSettings(settings),
      homePhotos: await homePhotoList(this.db, tenant.tenantId, business.id),
      live: Boolean(settings?.published && !settings.takenDownAt && org?.hold !== "suspended" && planIncludesOnline),
      // Whether the plan in force includes Bukzora Online (ADR-087); without it the storefront stays closed.
      planIncludesOnline,
      // ADR-103: what the plan shows. Items and photos over these stay saved and show again on a bigger plan.
      showLimits: { plan: limits.plan, onlineItems: limits.onlineItems, homePhotos: limits.homePhotos, productPhotos: limits.productPhotos },
      otherBusinessOnline: Boolean(otherOnline),
      listings: items.map((item) => ({
        ...this.presentListing(item.listing),
        name: item.name,
        kind: item.kind,
        priceMinor: item.priceMinor?.toString() ?? null,
        unit: item.unit,
        availability: item.archived ? null : availabilityOf(item, item.quantity),
        archived: item.archived,
        // Listed, still sold, but past the plan's limit: not on the storefront until there is room (ADR-103).
        hiddenByPlan: !item.archived && !shown.has(item.listing.id),
        photo: item.listing.productId ? (photos.get(item.listing.productId) ?? null) : null,
        // Things to fix before customers see them (ADR-078): a price shown that is missing, or no photo.
        warnings: [
          ...(item.listing.priceMode === "price" && item.priceMinor === null ? (["no_price"] as const) : []),
          ...(item.kind !== "service" && item.listing.productId && !photos.get(item.listing.productId) ? (["no_photo"] as const) : []),
          ...(item.archived ? (["archived"] as const) : []),
        ],
        isNew: Boolean(item.listing.newUntil && item.listing.newUntil >= today),
        promoActive: Boolean(item.listing.promoText && (!item.listing.promoFrom || item.listing.promoFrom <= today) && (!item.listing.promoTo || item.listing.promoTo >= today)),
      })),
    };
  }

  async saveSettings(tenant: TenantContext, raw: unknown) {
    const payload = onlineSettingsSchema.parse(raw);
    // Putting the storefront online needs a plan with Bukzora Online (ADR-087). Checked before the transaction.
    if (payload.published === true) await this.entitlements.assertFeature(tenant.tenantId, "online", "Bukzora Online is part of paid plans. Ask Bukzora to upgrade your plan to put your shop online.");
    return this.db.transaction(async (tx) => {
      const business = await requireBusiness(tx, tenant);
      const current = await this.settingsFor(tx, tenant.tenantId, business.id);
      if (payload.published === true && !current?.published) await this.assertCanPublish(tx, tenant, business, current);
      const next = {
        published: payload.published ?? current?.published ?? false,
        headline: payload.headline === undefined ? (current?.headline ?? null) : payload.headline,
        whatsappE164: payload.whatsappE164 === undefined ? (current?.whatsappE164 ?? null) : payload.whatsappE164 || null,
        hoursText: payload.hoursText === undefined ? (current?.hoursText ?? null) : payload.hoursText,
        showPhone: payload.showPhone ?? current?.showPhone ?? true,
        showOnGoogle: payload.showOnGoogle ?? current?.showOnGoogle ?? false,
        showPrices: payload.showPrices ?? current?.showPrices ?? true,
      };
      const publishedAt = next.published && !current?.published ? new Date() : (current?.publishedAt ?? null);
      await tx
        .insert(onlineSettings)
        .values({ tenantId: tenant.tenantId, businessId: business.id, ...next, publishedAt, updatedBy: tenant.userId })
        .onConflictDoUpdate({
          target: [onlineSettings.tenantId, onlineSettings.businessId],
          set: { ...next, publishedAt, updatedAt: new Date(), updatedBy: tenant.userId },
        });
      const changes = Object.fromEntries(
        (Object.keys(next) as (keyof typeof next)[]).filter((key) => (current ? current[key] : undefined) !== next[key]).map((key) => [key, { from: current ? current[key] : null, to: next[key] }]),
      );
      if (Object.keys(changes).length > 0) {
        const action = changes.published ? (next.published ? "online.published" : "online.unpublished") : "online.settings_changed";
        await this.audit.record(
          { tenantId: tenant.tenantId, actorUserId: tenant.userId, action, entityType: "online_settings", entityId: business.id, correlationId: tenant.correlationId, businessId: business.id, metadata: changes },
          tx,
        );
      }
      return this.presentSettings(await this.settingsFor(tx, tenant.tenantId, business.id));
    });
  }

  /** Items the owner can add: products, services and remembered typed items not listed yet. */
  async candidates(tenant: TenantContext, query: string, kind: OnlineAddAllKind = "all") {
    const business = await requireBusiness(this.db, tenant);
    const found = await this.findCandidates(this.db, tenant.tenantId, business.id, query, kind, 60);
    return {
      // How many "Add all" would add, beyond the first 40 shown.
      total: (await this.findCandidates(this.db, tenant.tenantId, business.id, query, kind, ADD_ALL_MAX)).length,
      items: found.slice(0, 40).map((row) => ({ productId: row.productId, savedItemId: row.savedItemId, name: row.name, kind: row.kind, priceMinor: row.priceMinor?.toString() ?? null })),
    };
  }

  /**
   * ADR-079: add every item the search finds (of one kind, or all) in one go, each with the same starting choices as
   * adding it alone. Up to 2,000 at a time.
   */
  async addAll(tenant: TenantContext, raw: unknown) {
    const payload = onlineAddAllSchema.parse(raw ?? {});
    const planLimits = await this.entitlements.showLimits(tenant.tenantId);
    return this.db.transaction(async (tx) => {
      const business = await requireBusiness(tx, tenant);
      // One "Add all" at a time per business, so two taps cannot list the same item twice.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`online-add-all:${business.id}`}))`);
      const { limits, room } = await this.roomOnline(tx, tenant.tenantId, business.id, planLimits);
      const candidates = await this.findCandidates(tx, tenant.tenantId, business.id, payload.q ?? "", payload.kind ?? "all", ADD_ALL_MAX);
      if (candidates.length === 0) return { added: 0, limitedTo: null };
      if (room === 0 && limits.onlineItems !== null) throw this.fullOnline(limits.plan, limits.onlineItems);
      // ADR-103: on a plan that shows a few items, "Add all" adds as many as there is room for, in A–Z order.
      const found = candidates.slice(0, room);
      const taken = new Set(
        (await tx.select({ slug: onlineListings.slug }).from(onlineListings).where(and(eq(onlineListings.tenantId, tenant.tenantId), eq(onlineListings.businessId, business.id)))).map((row) => row.slug),
      );
      const [{ next } = { next: 0 }] = await tx
        .select({ next: sql<number>`coalesce(max(${onlineListings.position}) + 1, 0)::int` })
        .from(onlineListings)
        .where(and(eq(onlineListings.tenantId, tenant.tenantId), eq(onlineListings.businessId, business.id)));
      const rows = found.map((item, index) => {
        const base = onlineSlug(item.name);
        let slug = base;
        for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
        taken.add(slug);
        return {
          id: newId(),
          tenantId: tenant.tenantId,
          businessId: business.id,
          productId: item.productId,
          savedItemId: item.savedItemId,
          slug,
          category: item.category,
          description: null,
          priceMode: (item.priceMinor === null ? "request" : "price") as OnlinePriceMode,
          availabilityMode: (item.countsStock ? "stock" : "contact") as OnlineAvailabilityMode,
          featured: false,
          position: next + index,
          createdBy: tenant.userId,
          updatedBy: tenant.userId,
        };
      });
      for (let start = 0; start < rows.length; start += 500) await tx.insert(onlineListings).values(rows.slice(start, start + 500));
      await this.audit.record(
        {
          tenantId: tenant.tenantId,
          actorUserId: tenant.userId,
          action: "online.listed_many",
          entityType: "online_settings",
          entityId: business.id,
          correlationId: tenant.correlationId,
          businessId: business.id,
          metadata: { count: rows.length, search: payload.q ?? "", kind: payload.kind ?? "all" },
        },
        tx,
      );
      return { added: rows.length, limitedTo: rows.length < candidates.length ? limits.onlineItems : null };
    });
  }

  private async findCandidates(executor: DbExecutor, tenantId: string, businessId: string, query: string, kind: OnlineAddAllKind, limit: number) {
    const term = query.trim().slice(0, 80);
    const like = term ? `%${term.replace(/[%_\\]/g, (match) => `\\${match}`)}%` : "%";
    const listed = await executor
      .select({ productId: onlineListings.productId, savedItemId: onlineListings.savedItemId })
      .from(onlineListings)
      .where(and(eq(onlineListings.tenantId, tenantId), eq(onlineListings.businessId, businessId)));
    const listedProducts = new Set(listed.flatMap((row) => (row.productId ? [row.productId] : [])));
    const listedSaved = new Set(listed.flatMap((row) => (row.savedItemId ? [row.savedItemId] : [])));
    const productRows =
      kind === "item"
        ? []
        : await executor
            .select({ id: products.id, name: products.name, priceMinor: products.priceMinor, trackStock: products.trackStock, category: products.category, itemType: catalogItems.itemType })
            .from(products)
            .leftJoin(catalogItems, and(eq(catalogItems.tenantId, products.tenantId), eq(catalogItems.id, products.catalogItemId)))
            .where(and(eq(products.tenantId, tenantId), eq(products.businessId, businessId), isNull(products.archivedAt), ilike(products.name, like)))
            .orderBy(asc(products.name))
            .limit(limit + listedProducts.size);
    // A remembered item already linked to a product is offered as that product.
    const savedRows =
      kind === "all" || kind === "item"
        ? await executor
            .select({ id: savedItems.id, name: savedItems.name, lastPriceMinor: savedItems.lastPriceMinor })
            .from(savedItems)
            .where(and(eq(savedItems.tenantId, tenantId), eq(savedItems.businessId, businessId), isNull(savedItems.archivedAt), isNull(savedItems.productId), ilike(savedItems.name, like)))
            .orderBy(asc(savedItems.name))
            .limit(limit + listedSaved.size)
        : [];
    return [
      ...productRows
        .filter((row) => !listedProducts.has(row.id))
        .map((row) => {
          const service = row.itemType === "service";
          return {
            productId: row.id as string | null,
            savedItemId: null as string | null,
            name: row.name,
            kind: (service ? "service" : "product") as "product" | "service" | "item",
            priceMinor: row.priceMinor,
            category: row.category,
            countsStock: !service && row.trackStock && (row.itemType ?? "physical") === "physical",
          };
        })
        .filter((row) => kind === "all" || row.kind === kind),
      ...savedRows
        .filter((row) => !listedSaved.has(row.id))
        .map((row) => ({ productId: null, savedItemId: row.id, name: row.name, kind: "item" as const, priceMinor: row.lastPriceMinor, category: null, countsStock: false })),
    ]
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, limit);
  }

  async addListing(tenant: TenantContext, raw: unknown) {
    const payload = onlineListingCreateSchema.parse(raw);
    const planLimits = await this.entitlements.showLimits(tenant.tenantId);
    return this.db.transaction(async (tx) => {
      const business = await requireBusiness(tx, tenant);
      // The same lock as "Add all", so two phones cannot both add the last item the plan shows (ADR-103).
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`online-add-all:${business.id}`}))`);
      let name: string;
      let price: bigint | null;
      let countsStock = false;
      let category: string | null = null;
      if (payload.productId) {
        const [product] = await tx
          .select({ name: products.name, priceMinor: products.priceMinor, trackStock: products.trackStock, category: products.category, itemType: catalogItems.itemType })
          .from(products)
          .leftJoin(catalogItems, and(eq(catalogItems.tenantId, products.tenantId), eq(catalogItems.id, products.catalogItemId)))
          .where(and(eq(products.tenantId, tenant.tenantId), eq(products.businessId, business.id), eq(products.id, payload.productId), isNull(products.archivedAt)))
          .limit(1);
        if (!product) throw new ApiError("NOT_FOUND", "That product was not found.", 404);
        name = product.name;
        price = product.priceMinor;
        countsStock = product.trackStock && (product.itemType ?? "physical") === "physical";
        category = product.category;
      } else {
        const [saved] = await tx
          .select({ name: savedItems.name, lastPriceMinor: savedItems.lastPriceMinor, productId: savedItems.productId })
          .from(savedItems)
          .where(and(eq(savedItems.tenantId, tenant.tenantId), eq(savedItems.businessId, business.id), eq(savedItems.id, payload.savedItemId as string), isNull(savedItems.archivedAt)))
          .limit(1);
        if (!saved) throw new ApiError("NOT_FOUND", "That item was not found.", 404);
        if (saved.productId) throw new ApiError("VALIDATION_ERROR", "This item is now a product. Add the product instead.", 400);
        name = saved.name;
        price = saved.lastPriceMinor;
      }
      const [already] = await tx
        .select({ id: onlineListings.id })
        .from(onlineListings)
        .where(and(eq(onlineListings.tenantId, tenant.tenantId), payload.productId ? eq(onlineListings.productId, payload.productId) : eq(onlineListings.savedItemId, payload.savedItemId as string)))
        .limit(1);
      if (already) throw new ApiError("ALREADY_LISTED", "That item is already on your storefront.", 409);
      const { limits, room } = await this.roomOnline(tx, tenant.tenantId, business.id, planLimits);
      if (room === 0 && limits.onlineItems !== null) throw this.fullOnline(limits.plan, limits.onlineItems);
      const slug = await this.freeSlug(tx, tenant.tenantId, business.id, onlineSlug(name));
      const [{ next } = { next: 0 }] = await tx
        .select({ next: sql<number>`coalesce(max(${onlineListings.position}) + 1, 0)::int` })
        .from(onlineListings)
        .where(and(eq(onlineListings.tenantId, tenant.tenantId), eq(onlineListings.businessId, business.id)));
      const id = newId();
      await tx.insert(onlineListings).values({
        id,
        tenantId: tenant.tenantId,
        businessId: business.id,
        productId: payload.productId ?? null,
        savedItemId: payload.savedItemId ?? null,
        slug,
        category: payload.category === undefined ? category : payload.category,
        description: payload.description ?? null,
        // Sensible starting points: the price if there is one, otherwise "Request price"; stock words if counted.
        priceMode: payload.priceMode ?? (price === null ? "request" : "price"),
        availabilityMode: payload.availabilityMode ?? (countsStock ? "stock" : "contact"),
        featured: payload.featured ?? false,
        newUntil: payload.newUntil ?? null,
        promoText: payload.promoText ?? null,
        promoFrom: payload.promoFrom ?? null,
        promoTo: payload.promoTo ?? null,
        position: payload.position ?? next,
        createdBy: tenant.userId,
        updatedBy: tenant.userId,
      });
      await this.audit.record(
        { tenantId: tenant.tenantId, actorUserId: tenant.userId, action: "online.listed", entityType: "online_listing", entityId: id, correlationId: tenant.correlationId, businessId: business.id, metadata: { name, slug } },
        tx,
      );
      return { id, slug };
    });
  }

  async updateListing(tenant: TenantContext, id: string, raw: unknown) {
    const payload = onlineListingUpdateSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      const business = await requireBusiness(tx, tenant);
      const listing = await this.requireListing(tx, tenant.tenantId, business.id, id);
      const promoFrom = payload.promoFrom === undefined ? listing.promoFrom : payload.promoFrom;
      const promoTo = payload.promoTo === undefined ? listing.promoTo : payload.promoTo;
      if (promoFrom && promoTo && promoFrom > promoTo) throw new ApiError("VALIDATION_ERROR", "The promotion ends before it starts.", 400, [{ field: "promoTo", message: "Choose a later end date." }]);
      const set = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined)) as Partial<ListingRow>;
      await tx
        .update(onlineListings)
        .set({ ...set, updatedAt: new Date(), updatedBy: tenant.userId })
        .where(and(eq(onlineListings.tenantId, tenant.tenantId), eq(onlineListings.id, listing.id)));
      const changed = Object.fromEntries(Object.entries(set).filter(([key, value]) => listing[key as keyof ListingRow] !== value).map(([key, value]) => [key, { from: listing[key as keyof ListingRow] ?? null, to: value }]));
      if (Object.keys(changed).length > 0) {
        await this.audit.record(
          { tenantId: tenant.tenantId, actorUserId: tenant.userId, action: "online.listing_changed", entityType: "online_listing", entityId: listing.id, correlationId: tenant.correlationId, businessId: business.id, metadata: changed },
          tx,
        );
      }
      return this.presentListing({ ...listing, ...set });
    });
  }

  async removeListing(tenant: TenantContext, id: string) {
    return this.db.transaction(async (tx) => {
      const business = await requireBusiness(tx, tenant);
      const listing = await this.requireListing(tx, tenant.tenantId, business.id, id);
      await tx.delete(onlineListings).where(and(eq(onlineListings.tenantId, tenant.tenantId), eq(onlineListings.id, listing.id)));
      await this.audit.record(
        { tenantId: tenant.tenantId, actorUserId: tenant.userId, action: "online.unlisted", entityType: "online_listing", entityId: listing.id, correlationId: tenant.correlationId, businessId: business.id, metadata: { slug: listing.slug } },
        tx,
      );
      return { id: listing.id };
    });
  }

  private async assertCanPublish(tx: DbExecutor, tenant: TenantContext, business: BusinessRow, current: SettingsRow | null) {
    if (current?.takenDownAt) {
      throw new ApiError("TAKEN_DOWN", `Bukzora support has taken this storefront down: ${current.takenDownReason ?? "no reason given"}. Contact Bukzora support.`, 403);
    }
    const [other] = await tx
      .select({ businessId: onlineSettings.businessId })
      .from(onlineSettings)
      .where(and(eq(onlineSettings.tenantId, tenant.tenantId), ne(onlineSettings.businessId, business.id), eq(onlineSettings.published, true)))
      .limit(1);
    if (other) throw new ApiError("OTHER_BUSINESS_ONLINE", "Another business of this company is already online at your link. Take it offline first.", 409);
    const [count] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(onlineListings)
      .where(and(eq(onlineListings.tenantId, tenant.tenantId), eq(onlineListings.businessId, business.id)));
    if ((count?.n ?? 0) === 0) throw new ApiError("NOTHING_LISTED", "Add at least one item before going online.", 400);
  }

  private async settingsFor(executor: DbExecutor, tenantId: string, businessId: string) {
    const [row] = await executor
      .select()
      .from(onlineSettings)
      .where(and(eq(onlineSettings.tenantId, tenantId), eq(onlineSettings.businessId, businessId)))
      .limit(1);
    return row ?? null;
  }

  private async requireListing(executor: DbExecutor, tenantId: string, businessId: string, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError("NOT_FOUND", "That item is not on your storefront.", 404);
    const [row] = await executor
      .select()
      .from(onlineListings)
      .where(and(eq(onlineListings.tenantId, tenantId), eq(onlineListings.businessId, businessId), eq(onlineListings.id, id)))
      .limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "That item is not on your storefront.", 404);
    return row;
  }

  /** "samsung-tv", then "samsung-tv-2", "samsung-tv-3"… within the business. */
  private async freeSlug(executor: DbExecutor, tenantId: string, businessId: string, base: string) {
    const taken = new Set(
      (
        await executor
          .select({ slug: onlineListings.slug })
          .from(onlineListings)
          .where(and(eq(onlineListings.tenantId, tenantId), eq(onlineListings.businessId, businessId), ilike(onlineListings.slug, `${base}%`)))
      ).map((row) => row.slug),
    );
    if (!taken.has(base)) return base;
    for (let n = 2; ; n += 1) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }

  private presentSettings(row: SettingsRow | null) {
    return {
      published: row?.published ?? false,
      headline: row?.headline ?? null,
      whatsappE164: row?.whatsappE164 ?? null,
      hoursText: row?.hoursText ?? null,
      showPhone: row?.showPhone ?? true,
      showOnGoogle: row?.showOnGoogle ?? false,
      showPrices: row?.showPrices ?? true,
      publishedAt: row?.publishedAt?.toISOString() ?? null,
      takenDown: row?.takenDownAt ? { at: row.takenDownAt.toISOString(), reason: row.takenDownReason } : null,
    };
  }

  private presentListing(row: ListingRow) {
    return {
      id: row.id,
      productId: row.productId,
      savedItemId: row.savedItemId,
      slug: row.slug,
      category: row.category,
      description: row.description,
      priceMode: row.priceMode as OnlinePriceMode,
      availabilityMode: row.availabilityMode as OnlineAvailabilityMode,
      featured: row.featured,
      newUntil: row.newUntil,
      promoText: row.promoText,
      promoFrom: row.promoFrom,
      promoTo: row.promoTo,
      position: row.position,
    };
  }
}
