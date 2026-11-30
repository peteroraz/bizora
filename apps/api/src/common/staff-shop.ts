import { and, asc, eq, isNull } from "drizzle-orm";
import type { DbExecutor } from "../db/database.js";
import { branches } from "../db/schema.js";
import { ApiError } from "./errors.js";
import type { TenantContext } from "./tenant-context.js";

/**
 * The shop a staff member works in (ADR-077): one shop, null for all shops, or, when nobody chose, the business's
 * first shop (its only shop, for most traders). Someone tied to one shop can only place staff in that shop.
 */
export async function resolveStaffShop(db: DbExecutor, tenant: TenantContext, businessId: string, requested: string | null | undefined): Promise<string | null> {
  if (tenant.membershipBranchId) {
    if (requested === null || (requested && requested !== tenant.membershipBranchId)) {
      throw new ApiError("FORBIDDEN", "You can only place staff in your own shop.", 403, [{ field: "branchId", message: "Choose your shop." }]);
    }
    return tenant.membershipBranchId;
  }
  if (requested === null) return null;
  if (requested) {
    const [shop] = await db
      .select({ id: branches.id, closedAt: branches.closedAt })
      .from(branches)
      .where(and(eq(branches.tenantId, tenant.tenantId), eq(branches.businessId, businessId), eq(branches.id, requested)))
      .limit(1);
    if (!shop) throw new ApiError("FORBIDDEN", "That shop is not in this business.", 403, [{ field: "branchId", message: "Choose one of your shops." }]);
    if (shop.closedAt) throw new ApiError("VALIDATION_ERROR", "That shop is closed. Choose an open shop.", 400, [{ field: "branchId", message: "Choose an open shop." }]);
    return shop.id;
  }
  const [first] = await db
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.tenantId, tenant.tenantId), eq(branches.businessId, businessId), isNull(branches.closedAt)))
    .orderBy(asc(branches.createdAt), asc(branches.id))
    .limit(1);
  // No open shop yet: all shops, so the person is placed as soon as one opens.
  return first?.id ?? null;
}
