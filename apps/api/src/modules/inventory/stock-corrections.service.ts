import { Inject, Injectable } from "@nestjs/common";
import { Permission, parseAmount, stockResetSchema, stockResetShopSchema, stockRevalueSchema } from "@bizora/contracts";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import {
  products,
  reorderRules,
  stockBalances,
  stockBatches,
  stockCountSessions,
  stockCounts,
  stockMovementBatches,
  stockRequests,
  stockTransferLines,
  stockTransfers,
} from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { productUnitsFor, requireBusiness, resolveBranch, unitFactor } from "./inventory-scope.js";
import { StockService } from "./stock.service.js";

type Context = Awaited<ReturnType<StockService["context"]>>;

const ROUND = (numerator: bigint, denominator: bigint) => {
  const negative = numerator < 0n;
  const absolute = negative ? -numerator : numerator;
  const result = (absolute * 2n + denominator) / (denominator * 2n);
  return negative ? -result : result;
};

const money = (minor: bigint | null) => (minor === null ? null : minor.toString());

/**
 * Correcting stock that was set up wrong (ADR-110): reset one product, or all stock in a shop, to start afresh; or
 * correct what the stock on hand cost. Every change is a visible line in the history and goes against capital, like
 * opening stock: it never changes past sales and never shows as a profit or a loss.
 */
@Injectable()
export class StockCorrectionsService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(StockService) private readonly stock: StockService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async reset(tenant: TenantContext, raw: unknown) {
    this.assertAllowed(tenant);
    const payload = stockResetSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      const context = await this.stock.context(tx, tenant, payload.productId, payload.branchId);
      if (!context.product.trackStock) throw new ApiError("STOCK_NOT_TRACKED", "Stock is not counted for this product.", 422);
      await this.assertNothingInProgress(tx, context, [context.product.id]);
      const result = await this.resetOne(tx, context, payload.reason);
      return { reset: 1, ...result };
    });
  }

  async resetShop(tenant: TenantContext, raw: unknown) {
    this.assertAllowed(tenant);
    const payload = stockResetShopSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      const business = await requireBusiness(tx, tenant);
      const branch = await resolveBranch(tx, tenant, business.id, payload.branchId);
      const rows = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.tenantId, tenant.tenantId), eq(products.businessId, business.id), eq(products.trackStock, true), isNull(products.archivedAt)));
      if (rows.length === 0) return { reset: 0, clearedMinor: "0" };
      const first = await this.stock.context(tx, tenant, rows[0]!.id, branch.id);
      await this.assertNothingInProgress(tx, first, rows.map((row) => row.id));
      let cleared = 0n;
      for (const row of rows) {
        const context = row.id === first.product.id ? first : await this.stock.context(tx, tenant, row.id, branch.id);
        cleared += BigInt((await this.resetOne(tx, context, payload.reason)).clearedMinor);
      }
      await this.audit.record(
        {
          tenantId: tenant.tenantId,
          actorUserId: tenant.userId,
          action: "stock.shop_reset",
          entityType: "branch",
          entityId: branch.id,
          correlationId: tenant.correlationId,
          businessId: business.id,
          branchId: branch.id,
          metadata: { reason: payload.reason, products: rows.length, clearedMinor: cleared.toString() },
          actorType: tenant.actorType ?? "HUMAN",
        },
        tx,
      );
      return { reset: rows.length, clearedMinor: cleared.toString() };
    });
  }

  /** Sets what the stock on hand in this shop cost, from the cost of one unit. The difference is one history line. */
  async revalue(tenant: TenantContext, raw: unknown) {
    this.assertAllowed(tenant);
    const payload = stockRevalueSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      const context = await this.stock.context(tx, tenant, payload.productId, payload.branchId);
      const { business, branch, product } = context;
      const unitCost = parseAmount(payload.unitCost, business.baseCurrencyCode.trim());
      if (unitCost === null || unitCost <= 0n) {
        throw new ApiError("VALIDATION_ERROR", "Enter what one cost, like 14500 or 14,500.", 400, [{ field: "unitCost", message: "Enter an amount." }]);
      }
      const units = (await productUnitsFor(tx, tenant.tenantId, [product.id])).get(product.id) ?? [];
      const factor = unitFactor(product, units, payload.unit);
      const balance = await this.lockedBalance(tx, context);
      if (balance.quantity <= 0n) {
        throw new ApiError("NO_STOCK", `There is no ${product.name} in ${branch.name} to put a value on. Record the stock first.`, 422);
      }
      const newValue = ROUND(balance.quantity * unitCost, factor);
      const delta = newValue - balance.valueMinor;
      const costPerBase = ROUND(unitCost * 1000n, factor);
      let movementId: string | null = null;
      if (delta !== 0n || balance.uncostedQuantity > 0n) {
        const result = await this.stock.applyMovement(tx, context, {
          type: "revalued",
          quantity: 0n,
          enteredQuantity: 0n,
          enteredUnit: payload.unit,
          valueMinor: delta,
          reason: "corrected",
          note: payload.reason,
        });
        movementId = result.id;
      }
      // What one costs now is also the product's cost price, so new stock with no cost given uses it.
      if (product.defaultCostMinor !== costPerBase) {
        await tx.update(products).set({ defaultCostMinor: costPerBase, updatedAt: new Date(), updatedBy: tenant.userId }).where(and(eq(products.tenantId, tenant.tenantId), eq(products.id, product.id)));
        await this.productChanged(tx, context, { cost: [money(product.defaultCostMinor), money(costPerBase)] }, `Stock value corrected: ${payload.reason}`);
      }
      await this.record(tx, context, "stock.revalued", movementId, { reason: payload.reason, fromMinor: balance.valueMinor.toString(), toMinor: newValue.toString() });
      return { movementId, fromMinor: balance.valueMinor.toString(), toMinor: newValue.toString(), changeMinor: delta.toString() };
    });
  }

  /** One product in one shop: stock and value to nothing, batches and serial numbers cleared, its numbers emptied. */
  private async resetOne(tx: DbExecutor, context: Context, reason: string) {
    const { tenant, business, branch, product } = context;
    const balance = await this.lockedBalance(tx, context);
    let movementId: string | null = null;
    if (balance.quantity !== 0n || balance.valueMinor !== 0n) {
      const result = await this.stock.applyMovement(tx, context, {
        type: "reset",
        quantity: -balance.quantity,
        enteredQuantity: balance.quantity < 0n ? -balance.quantity : balance.quantity,
        enteredUnit: product.baseUnit,
        valueMinor: -balance.valueMinor,
        reason: "reset",
        note: reason,
        mayGoBelowZero: true,
      });
      movementId = result.id;
      // Every batch in this shop is emptied, each kept on record with what the reset took from it.
      const held = await tx
        .select({ id: stockBatches.id, quantity: stockBatches.quantity })
        .from(stockBatches)
        .where(and(eq(stockBatches.tenantId, tenant.tenantId), eq(stockBatches.branchId, branch.id), eq(stockBatches.productId, product.id), ne(stockBatches.quantity, 0n)));
      for (const batch of held) {
        await tx.insert(stockMovementBatches).values({ id: newId(), tenantId: tenant.tenantId, businessId: business.id, movementId: result.id, batchId: batch.id, quantity: -batch.quantity });
      }
      if (held.length > 0) {
        await tx.update(stockBatches).set({ quantity: 0n, updatedAt: new Date() }).where(inArray(stockBatches.id, held.map((batch) => batch.id)));
      }
    }
    // Serial numbers still in this shop are cleared, and stay on record with a "cleared" event.
    const serials = await tx.execute(sql`
      UPDATE serial_numbers SET status = 'cleared', updated_at = now()
      WHERE tenant_id = ${tenant.tenantId} AND product_id = ${product.id} AND branch_id = ${branch.id} AND status IN ('in_stock', 'returned')
      RETURNING id`);
    const serialRows = (Array.isArray(serials) ? serials : (serials as { rows: unknown[] }).rows) as { id: string }[];
    for (const serial of serialRows) {
      await tx.execute(sql`
        INSERT INTO serial_number_events (id, tenant_id, serial_id, event, branch_id, movement_id, note, actor_user_id)
        VALUES (${newId()}, ${tenant.tenantId}, ${serial.id}, 'cleared', ${branch.id}, ${movementId}, ${`Stock reset: ${reason}`.slice(0, 240)}, ${tenant.userId})`);
    }
    // Requests waiting to change this stock would bring the old figures back: they are turned down, with the reason.
    await tx
      .update(stockRequests)
      .set({ status: "rejected", decidedBy: tenant.userId, decidedAt: new Date(), decisionNote: "Turned down: the stock was reset." })
      .where(and(eq(stockRequests.tenantId, tenant.tenantId), eq(stockRequests.branchId, branch.id), eq(stockRequests.productId, product.id), eq(stockRequests.status, "pending")));

    // Every number on the product is emptied (owner, 16 Dec 2026). Prices are shared by all shops.
    const changes: Record<string, [string | null, string | null]> = {};
    if (product.priceMinor !== null) changes.price = [money(product.priceMinor), null];
    if (product.defaultCostMinor !== null) changes.cost = [money(product.defaultCostMinor), null];
    if (product.lowStockLevel !== null) changes.lowStockLevel = [product.lowStockLevel.toString(), null];
    await tx
      .update(products)
      .set({ priceMinor: null, defaultCostMinor: null, lowStockLevel: null, lastPurchaseCostMinor: null, lastLandedCostMinor: null, updatedAt: new Date(), updatedBy: tenant.userId })
      .where(and(eq(products.tenantId, tenant.tenantId), eq(products.id, product.id)));
    await tx
      .delete(reorderRules)
      .where(and(eq(reorderRules.tenantId, tenant.tenantId), eq(reorderRules.productId, product.id), or(isNull(reorderRules.branchId), eq(reorderRules.branchId, branch.id))));
    if (Object.keys(changes).length > 0) await this.productChanged(tx, context, changes, `Stock reset: ${reason}`);
    await this.record(tx, context, "stock.reset", movementId, { reason, quantity: balance.quantity.toString(), clearedMinor: balance.valueMinor.toString(), serials: serialRows.length });
    return { movementId, quantity: balance.quantity.toString(), clearedMinor: balance.valueMinor.toString() };
  }

  /** Counts and transfers on the way would bring old figures back after a reset, so they must finish first. */
  private async assertNothingInProgress(tx: DbExecutor, context: Context, productIds: string[]) {
    const { tenant, branch } = context;
    const [session] = await tx
      .select({ id: stockCountSessions.id })
      .from(stockCountSessions)
      .where(and(eq(stockCountSessions.tenantId, tenant.tenantId), eq(stockCountSessions.branchId, branch.id), inArray(stockCountSessions.status, ["draft", "counting", "submitted", "approved"])))
      .limit(1);
    const [count] = await tx
      .select({ id: stockCounts.id })
      .from(stockCounts)
      .where(and(eq(stockCounts.tenantId, tenant.tenantId), eq(stockCounts.branchId, branch.id), inArray(stockCounts.productId, productIds), eq(stockCounts.status, "pending")))
      .limit(1);
    if (session || count) {
      throw new ApiError("COUNT_IN_PROGRESS", `A stock count in ${branch.name} is not finished. Finish or cancel it, then reset.`, 409);
    }
    const [moving] = await tx
      .select({ id: stockTransfers.id })
      .from(stockTransfers)
      .innerJoin(stockTransferLines, and(eq(stockTransferLines.tenantId, stockTransfers.tenantId), eq(stockTransferLines.transferId, stockTransfers.id)))
      .where(
        and(
          eq(stockTransfers.tenantId, tenant.tenantId),
          eq(stockTransfers.status, "dispatched"),
          or(eq(stockTransfers.fromBranchId, branch.id), eq(stockTransfers.toBranchId, branch.id)),
          inArray(stockTransferLines.productId, productIds),
        ),
      )
      .limit(1);
    if (moving) {
      throw new ApiError("TRANSFER_IN_PROGRESS", `Stock is on its way to or from ${branch.name}. Receive or cancel that transfer, then reset.`, 409);
    }
  }

  private async lockedBalance(tx: DbExecutor, context: Context) {
    const { tenant, branch, product } = context;
    await tx.execute(sql`SELECT 1 FROM stock_balances WHERE tenant_id = ${tenant.tenantId} AND branch_id = ${branch.id} AND product_id = ${product.id} FOR UPDATE`);
    const [balance] = await tx
      .select({ quantity: stockBalances.quantity, valueMinor: stockBalances.valueMinor, uncostedQuantity: stockBalances.uncostedQuantity })
      .from(stockBalances)
      .where(and(eq(stockBalances.tenantId, tenant.tenantId), eq(stockBalances.branchId, branch.id), eq(stockBalances.productId, product.id)))
      .limit(1);
    return balance ?? { quantity: 0n, valueMinor: 0n, uncostedQuantity: 0n };
  }

  private assertAllowed(tenant: TenantContext) {
    if (!tenant.permissions.includes(Permission.STOCK_CORRECT)) {
      throw new ApiError("FORBIDDEN", "Only an owner or a manager can reset stock or correct its value.", 403);
    }
  }

  private async productChanged(tx: DbExecutor, context: Context, changes: Record<string, [string | null, string | null]>, reason: string) {
    await this.audit.record(
      {
        tenantId: context.tenant.tenantId,
        actorUserId: context.tenant.userId,
        action: "product.updated",
        entityType: "product",
        entityId: context.product.id,
        correlationId: context.tenant.correlationId,
        businessId: context.business.id,
        actorType: context.tenant.actorType ?? "HUMAN",
        metadata: { changes, reason: reason.slice(0, 240), packsChanged: false },
      },
      tx,
    );
  }

  private async record(tx: DbExecutor, context: Context, action: string, movementId: string | null, details: Record<string, unknown>) {
    await this.audit.record(
      {
        tenantId: context.tenant.tenantId,
        actorUserId: context.tenant.userId,
        action,
        entityType: "product",
        entityId: context.product.id,
        correlationId: context.tenant.correlationId,
        businessId: context.business.id,
        branchId: context.branch.id,
        metadata: { movementOrCountId: movementId, ...details },
        actorType: context.tenant.actorType ?? "HUMAN",
      },
      tx,
    );
  }
}
