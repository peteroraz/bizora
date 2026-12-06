import { Inject, Injectable } from "@nestjs/common";
import {
  checkPhone,
  ENQUIRY_KEEP_MONTHS,
  ONLINE_ORDER_OLD_DAYS,
  ONLINE_ORDER_STATUSES,
  onlineOrderCode,
  onlineOrderCreateSchema,
  onlineOrderUpdateSchema,
  type OnlineOrder,
  type OnlineOrderStatus,
} from "@bizora/contracts";
import { and, count, desc, eq, gte, inArray, isNull, lt, max, or, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { memberships, onlineOrders, sales, users, type OnlineOrderLineRecord } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { requireBusiness } from "../inventory/inventory-scope.js";
import { NotificationService } from "../notifications/notification.service.js";
import { OnlineEnquiryService } from "./online-enquiry.service.js";
import { OnlinePublicService } from "./online-public.service.js";

/** At most this many orders from one phone number to one business a day. */
const PER_PHONE_PER_DAY = 5;
/** At most this many orders to one business an hour, so a flood cannot bury the shop. */
const PER_BUSINESS_PER_HOUR = 60;
/** A person takes longer than this to fill in the list and the form; a robot usually does not. */
const FASTEST_HUMAN_MS = 2500;
/** Owners and managers always get orders; others when the owner chose them for enquiries (ADR-080). */
const ALWAYS = ["OWNER", "MANAGER"];
/** Numbers start here, so the first order is W-1001. */
const FIRST_NUMBER = 1001;

/**
 * Orders from a storefront's order list (ADR-092). The customer gives a name and phone; the order is saved with a
 * number (W-1001) that goes into the WhatsApp message. The owner, managers and the people the owner chose see the
 * orders, and staff who sell make a sale from one. Kept 12 months, as enquiries.
 */
@Injectable()
export class OnlineOrderService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(OnlinePublicService) private readonly storefronts: OnlinePublicService,
    @Inject(OnlineEnquiryService) private readonly enquiries: OnlineEnquiryService,
  ) {}

  /** From the public storefront. A robot's order is not kept, but the answer looks the same. */
  async create(handle: string, raw: unknown) {
    const payload = onlineOrderCreateSchema.parse(raw);
    const shop = await this.storefronts.orderable(handle);
    if (payload.website || (payload.openedMs !== undefined && payload.openedMs < FASTEST_HUMAN_MS)) return { sent: true, code: null };
    const phone = checkPhone(payload.phone, shop.country);
    if (!phone?.ok) {
      throw new ApiError("VALIDATION_ERROR", "Check your phone number. From another country? Start with + and its country code.", 400, [{ field: "phone", message: "Check your phone number. From another country? Start with + and its country code." }]);
    }
    // The same item twice is one line; items no longer on the storefront are left out.
    const wanted = new Map<string, number>();
    for (const line of payload.lines) wanted.set(line.item, Math.min(9999, (wanted.get(line.item) ?? 0) + line.quantity));
    const lines: OnlineOrderLineRecord[] = [];
    for (const [slug, quantity] of wanted) {
      const item = shop.items.get(slug);
      if (item) lines.push({ listingId: item.listingId, productId: item.productId, savedItemId: item.savedItemId, name: item.name, unit: item.unit, quantity, priceMinor: item.priceMinor?.toString() ?? null });
    }
    if (lines.length === 0) throw new ApiError("VALIDATION_ERROR", "These items are no longer on this page. Look again and choose what you want.", 400, [{ field: "lines", message: "No items." }]);
    const total = lines.every((line) => line.priceMinor !== null) ? lines.reduce((sum, line) => sum + BigInt(line.priceMinor as string) * BigInt(line.quantity), 0n) : null;

    return this.db.transaction(async (tx) => {
      // One order at a time per business, so the limits and the numbers hold when many arrive together.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`online-order:${shop.businessId}`}))`);
      const [fromPhone] = await tx
        .select({ n: count() })
        .from(onlineOrders)
        .where(and(eq(onlineOrders.tenantId, shop.tenantId), eq(onlineOrders.businessId, shop.businessId), eq(onlineOrders.phoneE164, phone.e164), gte(onlineOrders.createdAt, new Date(Date.now() - 86_400_000))));
      if ((fromPhone?.n ?? 0) >= PER_PHONE_PER_DAY) {
        throw new ApiError("TOO_MANY_ORDERS", "You have sent a few orders today already. Send this one on WhatsApp without saving it, or wait for the business to reply.", 429);
      }
      const [lastHour] = await tx
        .select({ n: count() })
        .from(onlineOrders)
        .where(and(eq(onlineOrders.tenantId, shop.tenantId), eq(onlineOrders.businessId, shop.businessId), gte(onlineOrders.createdAt, new Date(Date.now() - 3_600_000))));
      if ((lastHour?.n ?? 0) >= PER_BUSINESS_PER_HOUR) {
        throw new ApiError("BUSY", "This business has many orders right now. Send yours on WhatsApp without saving it, or try again later.", 429);
      }
      const [last] = await tx.select({ n: max(onlineOrders.number) }).from(onlineOrders).where(and(eq(onlineOrders.tenantId, shop.tenantId), eq(onlineOrders.businessId, shop.businessId)));
      const number = Math.max(FIRST_NUMBER, (last?.n ?? FIRST_NUMBER - 1) + 1);
      const id = newId();
      await tx.insert(onlineOrders).values({
        id,
        tenantId: shop.tenantId,
        businessId: shop.businessId,
        number,
        name: payload.name,
        phoneE164: phone.e164,
        lines,
        totalMinor: total,
        currency: shop.currency,
        via: payload.via ?? null,
        consentedAt: new Date(),
      });
      const recipients = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(
            eq(memberships.tenantId, shop.tenantId),
            eq(memberships.status, "ACTIVE"),
            or(isNull(memberships.businessId), eq(memberships.businessId, shop.businessId)),
            or(inArray(memberships.role, ALWAYS), eq(memberships.receivesEnquiries, true)),
          ),
        );
      const code = onlineOrderCode(number);
      const items = lines.length === 1 ? `${lines[0]?.quantity} ${lines[0]?.name}` : `${lines.length} items`;
      await this.notifications.notify(tx, shop.tenantId, recipients.map((row) => row.id), {
        kind: "online.order",
        saleId: null,
        actorName: payload.name,
        data: { summary: `${code}, ${payload.name}: ${items}`, orderId: id },
      });
      await this.audit.record(
        { tenantId: shop.tenantId, actorUserId: null, action: "online.order_received", entityType: "online_order", entityId: id, correlationId: "public", businessId: shop.businessId, actorType: "SYSTEM", source: "storefront", metadata: { code, lines: lines.length } },
        tx,
      );
      await this.forgetOld(tx, shop.tenantId, shop.businessId);
      return { sent: true, code };
    });
  }

  async list(tenant: TenantContext, status: OnlineOrderStatus | "all") {
    const business = await this.requireReader(tenant);
    await this.forgetOld(this.db, tenant.tenantId, business.id);
    const rows = await this.db
      .select({ order: onlineOrders, handledByName: users.displayName, saleNumber: sql<string | null>`coalesce(${sales.saleNumber}, ${sales.invoiceNumber})` })
      .from(onlineOrders)
      .leftJoin(memberships, and(eq(memberships.tenantId, onlineOrders.tenantId), eq(memberships.id, onlineOrders.handledBy)))
      .leftJoin(users, eq(users.id, memberships.userId))
      .leftJoin(sales, and(eq(sales.tenantId, onlineOrders.tenantId), eq(sales.id, onlineOrders.saleId)))
      .where(and(eq(onlineOrders.tenantId, tenant.tenantId), eq(onlineOrders.businessId, business.id), status === "all" ? undefined : eq(onlineOrders.status, status)))
      .orderBy(desc(onlineOrders.createdAt))
      .limit(200);
    const [open] = await this.db
      .select({ n: count() })
      .from(onlineOrders)
      .where(and(eq(onlineOrders.tenantId, tenant.tenantId), eq(onlineOrders.businessId, business.id), eq(onlineOrders.status, "open")));
    return { openCount: Number(open?.n ?? 0), items: rows.map((row) => this.present(row.order, row.handledByName, row.saleNumber)) };
  }

  /** Close an order no sale will come from (the customer did not buy, or sent it twice), or open it again. */
  async update(tenant: TenantContext, id: string, raw: unknown) {
    const payload = onlineOrderUpdateSchema.parse(raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError("NOT_FOUND", "That order was not found.", 404);
    const business = await this.requireReader(tenant);
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(onlineOrders)
        .where(and(eq(onlineOrders.tenantId, tenant.tenantId), eq(onlineOrders.businessId, business.id), eq(onlineOrders.id, id)))
        .for("update")
        .limit(1);
      if (!row) throw new ApiError("NOT_FOUND", "That order was not found.", 404);
      if (row.status === "sold") throw new ApiError("CONFLICT", "A sale was made from this order. Cancel the sale to open the order again.", 409);
      const [updated] = await tx
        .update(onlineOrders)
        .set(payload.status === "closed" ? { status: "closed", handledBy: tenant.membershipId, handledAt: new Date() } : { status: "open", handledBy: null, handledAt: null })
        .where(and(eq(onlineOrders.tenantId, tenant.tenantId), eq(onlineOrders.id, row.id)))
        .returning();
      await this.audit.record(
        { tenantId: tenant.tenantId, actorUserId: tenant.userId, action: "online.order_changed", entityType: "online_order", entityId: row.id, correlationId: tenant.correlationId, businessId: business.id, metadata: { code: onlineOrderCode(row.number), from: row.status, to: payload.status } },
        tx,
      );
      return this.present(updated ?? row, null, null);
    });
  }

  private async requireReader(tenant: TenantContext) {
    if (!(await this.enquiries.canRead(tenant))) throw new ApiError("FORBIDDEN", "Only the owner, managers and people the owner chose can see online orders.", 403);
    return requireBusiness(this.db, tenant);
  }

  /** Orders older than 12 months are deleted, as enquiries (ADR-080). */
  private async forgetOld(executor: DbExecutor, tenantId: string, businessId: string) {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - ENQUIRY_KEEP_MONTHS);
    await executor.delete(onlineOrders).where(and(eq(onlineOrders.tenantId, tenantId), eq(onlineOrders.businessId, businessId), lt(onlineOrders.createdAt, cutoff)));
  }

  private present(row: typeof onlineOrders.$inferSelect, handledByName: string | null, saleNumber: string | null): OnlineOrder {
    const status = (ONLINE_ORDER_STATUSES as readonly string[]).includes(row.status) ? (row.status as OnlineOrderStatus) : "open";
    return {
      id: row.id,
      code: onlineOrderCode(row.number),
      name: row.name,
      phoneE164: row.phoneE164,
      lines: row.lines,
      totalMinor: row.totalMinor?.toString() ?? null,
      currency: row.currency.trim(),
      via: row.via,
      status,
      old: status === "open" && row.createdAt.getTime() < Date.now() - ONLINE_ORDER_OLD_DAYS * 86_400_000,
      saleId: row.saleId,
      saleNumber,
      handledAt: row.handledAt?.toISOString() ?? null,
      handledByName,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
