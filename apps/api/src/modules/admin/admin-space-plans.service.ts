import { Inject, Injectable } from "@nestjs/common";
import {
  SPACE_PLAN_LIMITS,
  SPACE_PLAN_MONTHS,
  spacePlanCreateSchema,
  spacePlanEditSchema,
  spacePlanLimitsSchema,
  spacePlanPricesSchema,
  userFeatureChangeSchema,
  userPlanChangeSchema,
  type SpaceProduct,
} from "@bizora/contracts";
import { and, asc, eq, ne } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { AppDatabase } from "../../db/database.js";
import { spaceMembers, spacePlanPrices, spacePlans, spaces, userFeatures, userPlans, users } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { SpaceEntitlementsService } from "../spaces/space-entitlements.service.js";
import { AdminAuditService } from "./admin-audit.service.js";

type Actor = { staffId: string; staffEmail: string; ip?: string | null };

/**
 * My Books and Cooperatives plans, and a person's pilot switches and My Books plan, in the Admin portal (ADR-108).
 * Staff see names, plans and counts only: never what is recorded in a book or a group.
 */
@Injectable()
export class AdminSpacePlansService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AdminAuditService) private readonly audit: AdminAuditService,
    @Inject(SpaceEntitlementsService) private readonly entitlements: SpaceEntitlementsService,
  ) {}

  async plans() {
    const [rows, prices, people] = await Promise.all([
      this.db.select().from(spacePlans).orderBy(asc(spacePlans.product), asc(spacePlans.kind), asc(spacePlans.name)),
      this.db.select().from(spacePlanPrices).orderBy(asc(spacePlanPrices.months)),
      this.db.select({ code: userPlans.planCode }).from(userPlans),
    ]);
    // People staff put on a plan by hand. Group subscriptions arrive with CO12.
    const count = (code: string) => people.filter((row) => row.code === code).length;
    return {
      items: rows.map((plan) => ({
        code: plan.code,
        product: plan.product,
        name: plan.name,
        description: plan.description,
        kind: plan.kind,
        isDefault: plan.isDefault,
        retired: plan.retired,
        limits: Object.fromEntries(SPACE_PLAN_LIMITS[plan.product].map((key) => [key, Number(plan.limits[key] ?? 0)])),
        prices: prices.filter((price) => price.planCode === plan.code).map((price) => ({ months: price.months, currency: price.currency, priceMinor: price.priceMinor.toString() })),
        chosenFor: count(plan.code),
      })),
    };
  }

  async createPlan(raw: unknown, actor: Actor) {
    const input = spacePlanCreateSchema.parse(raw ?? {});
    const limits = this.limits(input.product, input.limits);
    const [taken] = await this.db.select({ code: spacePlans.code }).from(spacePlans).where(eq(spacePlans.code, input.code)).limit(1);
    if (taken) throw new ApiError("CONFLICT", "A plan with that code already exists.", 409, [{ field: "code", message: "Taken." }]);
    await this.db.insert(spacePlans).values({ code: input.code, product: input.product, name: input.name, description: input.description || null, kind: input.kind, limits });
    await this.log(actor, "space_plan.created", input.reason, { code: input.code, product: input.product, limits });
    return this.plans();
  }

  /** Changes apply at once: these plans are not sold for a fixed period yet. */
  async updatePlan(code: string, raw: unknown, actor: Actor) {
    const input = spacePlanEditSchema.parse(raw ?? {});
    const plan = await this.plan(code);
    const limits = this.limits(plan.product, input.limits);
    const retired = input.retired ?? plan.retired;
    const isDefault = input.isDefault ?? plan.isDefault;
    if (isDefault && plan.product !== "my_books") throw new ApiError("CONFLICT", "Only a My Books plan can be the default. A group's plan follows its number of members.", 409);
    if (isDefault && retired) throw new ApiError("CONFLICT", "The default plan cannot be retired. Make another plan the default first.", 409);
    if (plan.isDefault && !isDefault) throw new ApiError("CONFLICT", "Make another My Books plan the default instead: there must always be one.", 409);
    await this.db.transaction(async (tx) => {
      if (isDefault && !plan.isDefault) {
        await tx.update(spacePlans).set({ isDefault: false, updatedAt: new Date() }).where(and(eq(spacePlans.product, plan.product), ne(spacePlans.code, code)));
      }
      await tx.update(spacePlans).set({ name: input.name, description: input.description || null, limits, retired, isDefault, updatedAt: new Date() }).where(eq(spacePlans.code, code));
    });
    await this.log(actor, "space_plan.changed", input.reason, { code, from: plan.limits, to: limits, retired, isDefault });
    return this.plans();
  }

  async setPrices(code: string, raw: unknown, actor: Actor) {
    const input = spacePlanPricesSchema.parse(raw ?? {});
    const plan = await this.plan(code);
    if (plan.kind !== "paid") throw new ApiError("CONFLICT", "Only paid plans have prices.", 409);
    const allowed: readonly number[] = SPACE_PLAN_MONTHS[plan.product];
    const wrong = input.prices.find((price) => !allowed.includes(price.months));
    if (wrong) throw new ApiError("VALIDATION_FAILED", plan.product === "cooperatives" ? "Groups pay by the year." : "Prices are for 1 or 12 months.", 400, [{ field: "months", message: String(wrong.months) }]);
    await this.db.transaction(async (tx) => {
      await tx.delete(spacePlanPrices).where(and(eq(spacePlanPrices.planCode, code), eq(spacePlanPrices.currency, input.currency)));
      if (input.prices.length > 0) {
        await tx.insert(spacePlanPrices).values(input.prices.map((price) => ({ planCode: code, months: price.months, currency: input.currency, priceMinor: BigInt(price.priceMinor) })));
      }
    });
    await this.log(actor, "space_plan.prices_changed", input.reason, { code, currency: input.currency, prices: input.prices });
    return this.plans();
  }

  /** A person's books and groups as staff may see them: switches, plan, and the names and roles of their spaces. */
  async person(userId: string) {
    await this.requirePerson(userId);
    const [features, plan, memberships] = await Promise.all([
      this.entitlements.features(userId),
      this.entitlements.myBooksPlan(userId),
      this.db
        .select({ kind: spaces.kind, name: spaces.name, status: spaces.status, role: spaceMembers.role, joinedAt: spaceMembers.joinedAt })
        .from(spaceMembers)
        .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
        .where(and(eq(spaceMembers.userId, userId), eq(spaceMembers.status, "active")))
        .orderBy(asc(spaces.kind), asc(spaces.name)),
    ]);
    return {
      features,
      myBooksPlan: { code: plan.code, name: plan.name, chosen: plan.chosen },
      spaces: memberships.map((row) => ({ ...row, joinedAt: row.joinedAt.toISOString() })),
    };
  }

  async setFeature(userId: string, raw: unknown, actor: Actor) {
    const input = userFeatureChangeSchema.parse(raw ?? {});
    await this.requirePerson(userId);
    await this.db
      .insert(userFeatures)
      .values({ userId, feature: input.feature, enabled: input.enabled, reason: input.reason, changedByStaffId: actor.staffId })
      .onConflictDoUpdate({ target: [userFeatures.userId, userFeatures.feature], set: { enabled: input.enabled, reason: input.reason, changedByStaffId: actor.staffId, updatedAt: new Date() } });
    await this.log(actor, "person.feature_changed", input.reason, { feature: input.feature, enabled: input.enabled }, userId);
    return this.person(userId);
  }

  /** Chooses a person's My Books plan; null puts them back on the default. */
  async setPlan(userId: string, raw: unknown, actor: Actor) {
    const input = userPlanChangeSchema.parse(raw ?? {});
    await this.requirePerson(userId);
    if (input.planCode === null) {
      await this.db.delete(userPlans).where(eq(userPlans.userId, userId));
    } else {
      const plan = await this.plan(input.planCode);
      if (plan.product !== "my_books" || plan.retired) throw new ApiError("VALIDATION_FAILED", "Choose a My Books plan that is not retired.", 400, [{ field: "planCode", message: input.planCode }]);
      await this.db
        .insert(userPlans)
        .values({ userId, planCode: plan.code, changedByStaffId: actor.staffId })
        .onConflictDoUpdate({ target: userPlans.userId, set: { planCode: plan.code, changedByStaffId: actor.staffId, updatedAt: new Date() } });
    }
    await this.log(actor, "person.my_books_plan_changed", input.reason, { planCode: input.planCode }, userId);
    return this.person(userId);
  }

  private limits(product: SpaceProduct, raw: Record<string, number>) {
    const parsed = spacePlanLimitsSchema(product).safeParse(raw);
    if (!parsed.success) {
      const missing = SPACE_PLAN_LIMITS[product].filter((key) => raw[key] === undefined);
      throw new ApiError("VALIDATION_FAILED", missing.length ? `Fill in every number: ${missing.join(", ")}.` : "Use whole numbers from 0 for every limit.", 400);
    }
    if (product === "cooperatives" && parsed.data.members < 1) throw new ApiError("VALIDATION_FAILED", "A group plan needs room for at least 1 member.", 400, [{ field: "members", message: "0" }]);
    return parsed.data as Record<string, number>;
  }

  private async plan(code: string) {
    const [plan] = await this.db.select().from(spacePlans).where(eq(spacePlans.code, code)).limit(1);
    if (!plan) throw new ApiError("NOT_FOUND", "Plan not found.", 404);
    return plan;
  }

  private async requirePerson(userId: string) {
    const [user] = await this.db.select({ kind: users.kind }).from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new ApiError("NOT_FOUND", "Person not found.", 404);
    if (user.kind !== "person") throw new ApiError("CONFLICT", "Shop staff sign in on a shop phone and can't have books or groups.", 409);
  }

  private async log(actor: Actor, action: string, reason: string, metadata: Record<string, unknown>, userId?: string) {
    await this.audit.record({ staffId: actor.staffId, staffEmail: actor.staffEmail, action, targetType: userId ? "person" : "space_plan", targetId: userId ?? null, tenantId: null, reason, metadata, ip: actor.ip ?? null });
  }
}
