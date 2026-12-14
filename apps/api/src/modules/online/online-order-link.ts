import { and, eq } from "drizzle-orm";
import type { TenantContext } from "../../common/tenant-context.js";
import type { DbExecutor } from "../../db/database.js";
import { onlineOrders } from "../../db/schema.js";

/**
 * ADR-092, inside a sale's transaction: the sale was made from this online order. The first sale marks the order as
 * sold. A later one (two staff at once, or a sale saved offline arriving late) is still kept and still counts as
 * Bukzora Online; the order stays with the first. Answers whether the order belongs to the business.
 */
export async function linkOnlineOrder(tx: DbExecutor, tenant: TenantContext, businessId: string, orderId: string, saleId: string) {
  const [row] = await tx
    .select({ id: onlineOrders.id, status: onlineOrders.status })
    .from(onlineOrders)
    .where(and(eq(onlineOrders.tenantId, tenant.tenantId), eq(onlineOrders.businessId, businessId), eq(onlineOrders.id, orderId)))
    .for("update")
    .limit(1);
  if (!row) return false;
  if (row.status !== "sold") {
    await tx
      .update(onlineOrders)
      .set({ status: "sold", saleId, handledBy: tenant.membershipId, handledAt: new Date() })
      .where(and(eq(onlineOrders.tenantId, tenant.tenantId), eq(onlineOrders.id, row.id)));
  }
  return true;
}

/** A cancelled sale gives its order back to the list, so it can be sold again or closed. */
export async function unlinkOnlineOrder(tx: DbExecutor, tenantId: string, saleId: string) {
  await tx
    .update(onlineOrders)
    .set({ status: "open", saleId: null, handledBy: null, handledAt: null })
    .where(and(eq(onlineOrders.tenantId, tenantId), eq(onlineOrders.saleId, saleId), eq(onlineOrders.status, "sold")));
}
