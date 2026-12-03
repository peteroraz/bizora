import { Inject, Injectable } from "@nestjs/common";
import { checkPhone, ENQUIRY_KEEP_MONTHS, enquiryCreateSchema, enquiryUpdateSchema, handleSchema, type EnquiryStatus } from "@bizora/contracts";
import { and, count, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { businesses, customers, memberships, onlineEnquiries, onlineListings, onlineSettings, organizations, products, savedItems, users } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { NotificationService } from "../notifications/notification.service.js";
import { requireBusiness } from "../inventory/inventory-scope.js";

/** At most this many enquiries from one phone number to one business a day. */
const PER_PHONE_PER_DAY = 3;
/** At most this many enquiries to one business an hour, so a flood cannot bury the owner. */
const PER_BUSINESS_PER_HOUR = 60;
/** A person takes longer than this to fill in the form; a robot usually does not. */
const FASTEST_HUMAN_MS = 2500;
/** Owners and managers always get enquiries (ADR-080); others when the owner chose them. */
const ALWAYS = ["OWNER", "MANAGER"];

/**
 * Enquiries from a storefront (ADR-080): a customer's name, phone, where they are and what they want, sent to the
 * owner, managers and the people the owner chose. Kept 12 months. Only those people read them.
 */
@Injectable()
export class OnlineEnquiryService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
  ) {}

  /** From the public storefront. Answers the same way whether or not a robot's enquiry was kept. */
  async create(handle: string, raw: unknown) {
    const payload = enquiryCreateSchema.parse(raw);
    const live = await this.live(handle);
    // A robot fills the field people never see, or sends the form at once: say thanks and keep nothing.
    if (payload.website || (payload.openedMs !== undefined && payload.openedMs < FASTEST_HUMAN_MS)) return { sent: true };
    const phone = checkPhone(payload.phone, live.country);
    if (!phone?.ok) {
      throw new ApiError("VALIDATION_ERROR", "Check your phone number. From another country? Start with + and its country code.", 400, [{ field: "phone", message: "Check your phone number. From another country? Start with + and its country code." }]);
    }
    return this.db.transaction(async (tx) => {
      // One enquiry at a time per business, so the limits below hold when many arrive together.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`online-enquiry:${live.businessId}`}))`);
      const dayAgo = new Date(Date.now() - 86_400_000);
      const [fromPhone] = await tx
        .select({ n: count() })
        .from(onlineEnquiries)
        .where(and(eq(onlineEnquiries.tenantId, live.tenantId), eq(onlineEnquiries.businessId, live.businessId), eq(onlineEnquiries.phoneE164, phone.e164), gte(onlineEnquiries.createdAt, dayAgo)));
      if ((fromPhone?.n ?? 0) >= PER_PHONE_PER_DAY) {
        throw new ApiError("TOO_MANY_ENQUIRIES", "You have already sent a few messages today. The business will reply soon, or message them on WhatsApp.", 429);
      }
      const [lastHour] = await tx
        .select({ n: count() })
        .from(onlineEnquiries)
        .where(and(eq(onlineEnquiries.tenantId, live.tenantId), eq(onlineEnquiries.businessId, live.businessId), gte(onlineEnquiries.createdAt, new Date(Date.now() - 3_600_000))));
      if ((lastHour?.n ?? 0) >= PER_BUSINESS_PER_HOUR) {
        throw new ApiError("BUSY", "This business has many messages right now. Try again later, or message them on WhatsApp.", 429);
      }
      let listing: { id: string; name: string } | null = null;
      if (payload.item) {
        const [row] = await tx
          .select({ id: onlineListings.id, slug: onlineListings.slug })
          .from(onlineListings)
          .where(and(eq(onlineListings.tenantId, live.tenantId), eq(onlineListings.businessId, live.businessId), eq(onlineListings.slug, payload.item)))
          .limit(1);
        if (row) listing = { id: row.id, name: await this.itemName(tx, live.tenantId, row.id) };
      }
      const id = newId();
      await tx.insert(onlineEnquiries).values({
        id,
        tenantId: live.tenantId,
        businessId: live.businessId,
        listingId: listing?.id ?? null,
        itemName: listing?.name ?? null,
        name: payload.name,
        phoneE164: phone.e164,
        location: payload.location ?? null,
        comment: payload.comment ?? null,
        via: payload.via ?? null,
        consentedAt: new Date(),
      });
      const recipients = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(
            eq(memberships.tenantId, live.tenantId),
            eq(memberships.status, "ACTIVE"),
            or(isNull(memberships.businessId), eq(memberships.businessId, live.businessId)),
            or(inArray(memberships.role, ALWAYS), eq(memberships.receivesEnquiries, true)),
          ),
        );
      await this.notifications.notify(tx, live.tenantId, recipients.map((row) => row.id), {
        kind: "online.enquiry",
        saleId: null,
        actorName: payload.name,
        data: { summary: listing ? `${payload.name}: ${listing.name}` : payload.name, enquiryId: id },
      });
      await this.audit.record(
        { tenantId: live.tenantId, actorUserId: null, action: "online.enquiry_received", entityType: "online_enquiry", entityId: id, correlationId: "public", businessId: live.businessId, actorType: "SYSTEM", source: "storefront", metadata: { item: listing?.name ?? null } },
        tx,
      );
      await this.forgetOld(tx, live.tenantId, live.businessId);
      return { sent: true };
    });
  }

  async list(tenant: TenantContext, status: EnquiryStatus | "all") {
    const business = await this.requireReader(tenant);
    await this.forgetOld(this.db, tenant.tenantId, business.id);
    const rows = await this.db
      .select({ enquiry: onlineEnquiries, handledByName: users.displayName })
      .from(onlineEnquiries)
      .leftJoin(memberships, and(eq(memberships.tenantId, onlineEnquiries.tenantId), eq(memberships.id, onlineEnquiries.handledBy)))
      .leftJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(onlineEnquiries.tenantId, tenant.tenantId), eq(onlineEnquiries.businessId, business.id), status === "all" ? undefined : eq(onlineEnquiries.status, status)))
      .orderBy(desc(onlineEnquiries.createdAt))
      .limit(200);
    const [open] = await this.db
      .select({ n: count() })
      .from(onlineEnquiries)
      .where(and(eq(onlineEnquiries.tenantId, tenant.tenantId), eq(onlineEnquiries.businessId, business.id), eq(onlineEnquiries.status, "new")));
    return { newCount: Number(open?.n ?? 0), items: rows.map((row) => this.present(row.enquiry, row.handledByName)) };
  }

  async update(tenant: TenantContext, id: string, raw: unknown) {
    const payload = enquiryUpdateSchema.parse(raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError("NOT_FOUND", "That enquiry was not found.", 404);
    const business = await this.requireReader(tenant);
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(onlineEnquiries)
        .where(and(eq(onlineEnquiries.tenantId, tenant.tenantId), eq(onlineEnquiries.businessId, business.id), eq(onlineEnquiries.id, id)))
        .limit(1);
      if (!row) throw new ApiError("NOT_FOUND", "That enquiry was not found.", 404);
      if (payload.customerId) {
        const [customer] = await tx
          .select({ id: customers.id })
          .from(customers)
          .where(and(eq(customers.tenantId, tenant.tenantId), eq(customers.businessId, business.id), eq(customers.id, payload.customerId)))
          .limit(1);
        if (!customer) throw new ApiError("NOT_FOUND", "That customer was not found.", 404);
      }
      const status = payload.status ?? row.status;
      const set = {
        status,
        ...(payload.status && payload.status !== row.status
          ? status === "handled"
            ? { handledBy: tenant.membershipId, handledAt: new Date() }
            : { handledBy: null, handledAt: null }
          : {}),
        ...(payload.customerId ? { customerId: payload.customerId } : {}),
      };
      const [updated] = await tx.update(onlineEnquiries).set(set).where(and(eq(onlineEnquiries.tenantId, tenant.tenantId), eq(onlineEnquiries.id, row.id))).returning();
      await this.audit.record(
        { tenantId: tenant.tenantId, actorUserId: tenant.userId, action: "online.enquiry_changed", entityType: "online_enquiry", entityId: row.id, correlationId: tenant.correlationId, businessId: business.id, metadata: { from: row.status, to: status, customerId: payload.customerId ?? null } },
        tx,
      );
      return this.present(updated ?? row, null);
    });
  }

  /** Owners and managers, and the people the owner chose (ADR-080). PIN staff on a shop phone never. */
  async canRead(tenant: TenantContext) {
    if (tenant.deviceId) return false;
    if (ALWAYS.includes(tenant.role)) return true;
    const [row] = await this.db.select({ receives: memberships.receivesEnquiries }).from(memberships).where(and(eq(memberships.tenantId, tenant.tenantId), eq(memberships.id, tenant.membershipId))).limit(1);
    return Boolean(row?.receives);
  }

  private async requireReader(tenant: TenantContext) {
    if (!(await this.canRead(tenant))) throw new ApiError("FORBIDDEN", "Only the owner, managers and people the owner chose can see enquiries.", 403);
    return requireBusiness(this.db, tenant);
  }

  /** Enquiries older than 12 months are deleted (ADR-080). Done as enquiries arrive or are read; there is no timer. */
  private async forgetOld(executor: DbExecutor, tenantId: string, businessId: string) {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - ENQUIRY_KEEP_MONTHS);
    await executor.delete(onlineEnquiries).where(and(eq(onlineEnquiries.tenantId, tenantId), eq(onlineEnquiries.businessId, businessId), lt(onlineEnquiries.createdAt, cutoff)));
  }

  private async itemName(tx: DbExecutor, tenantId: string, listingId: string) {
    const [row] = await tx
      .select({ product: products.name, saved: savedItems.name })
      .from(onlineListings)
      .leftJoin(products, and(eq(products.tenantId, onlineListings.tenantId), eq(products.id, onlineListings.productId)))
      .leftJoin(savedItems, and(eq(savedItems.tenantId, onlineListings.tenantId), eq(savedItems.id, onlineListings.savedItemId)))
      .where(and(eq(onlineListings.tenantId, tenantId), eq(onlineListings.id, listingId)))
      .limit(1);
    return row?.product ?? row?.saved ?? "";
  }

  private async live(handle: string) {
    const parsed = handleSchema.safeParse(handle);
    if (!parsed.success) throw new ApiError("NOT_FOUND", "This page is not available.", 404);
    const [row] = await this.db
      .select({ tenantId: organizations.id, businessId: onlineSettings.businessId, country: businesses.countryCode })
      .from(organizations)
      .innerJoin(onlineSettings, eq(onlineSettings.tenantId, organizations.id))
      .innerJoin(businesses, and(eq(businesses.tenantId, onlineSettings.tenantId), eq(businesses.id, onlineSettings.businessId)))
      .where(and(eq(organizations.handle, parsed.data), eq(organizations.bizoraHold, "none"), eq(onlineSettings.published, true), isNull(onlineSettings.takenDownAt)))
      .limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "This page is not available.", 404);
    if (!(await this.entitlements.hasFeature(row.tenantId, "online"))) throw new ApiError("NOT_FOUND", "This page is not available.", 404);
    return { ...row, country: row.country.trim() };
  }

  private present(row: typeof onlineEnquiries.$inferSelect, handledByName: string | null) {
    return {
      id: row.id,
      name: row.name,
      phoneE164: row.phoneE164,
      location: row.location,
      comment: row.comment,
      itemName: row.itemName,
      status: row.status as EnquiryStatus,
      handledAt: row.handledAt?.toISOString() ?? null,
      handledByName,
      customerId: row.customerId,
      via: row.via,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
