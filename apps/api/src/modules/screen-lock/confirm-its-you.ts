import { type CallHandler, type ExecutionContext, Inject, Injectable, type NestInterceptor, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { ConfirmAction } from "@bizora/contracts";
import { and, eq, inArray } from "drizzle-orm";
import type { Request } from "express";
import { from, type Observable, switchMap, tap } from "rxjs";
import { ApiError } from "../../common/errors.js";
import { TENANT_CONTEXT_KEY, type TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase } from "../../db/database.js";
import { memberships, organizations, products, users } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { AUTH_IDENTITY_KEY } from "../identity/session.guard.js";
import type { SessionService } from "../identity/session.service.js";
import { NotificationService } from "../notifications/notification.service.js";
import { ScreenLockService } from "./screen-lock.service.js";

type Identity = Awaited<ReturnType<SessionService["requireIdentity"]>>;
type Req = Request & { [AUTH_IDENTITY_KEY]?: Identity; [TENANT_CONTEXT_KEY]?: TenantContext };

export type ConfirmOptions = {
  /** Only ask when this says so, such as a product's price actually changing. */
  when?: (request: Req, db: AppDatabase) => boolean | Promise<boolean>;
  /** Where the owner's alert opens. */
  href?: (request: Req) => string | null;
  /** False for actions the owner doesn't need to hear about (approving is everyday work). */
  alert?: boolean;
};

const CONFIRM_KEY = "bukzora:confirm-its-you";

/**
 * "Confirm it's you" (ADR-126): the action only runs when the person opened the screen lock, signed in or confirmed in
 * the last 2 minutes. Otherwise it answers 428 CONFIRM_ITS_YOU; the phone asks for fingerprint, face, PIN or password
 * (the staff PIN on a shop phone), then sends the action again. Checked by the API, so it can't be skipped.
 */
export const ConfirmItsYou = (action: ConfirmAction, options: ConfirmOptions = {}) => SetMetadata(CONFIRM_KEY, { action, ...options });

@Injectable()
export class ConfirmItsYouInterceptor implements NestInterceptor {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(ScreenLockService) private readonly lock: ScreenLockService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();
    const rule = this.reflector.get<({ action: ConfirmAction } & ConfirmOptions) | undefined>(CONFIRM_KEY, context.getHandler());
    if (!rule) return next.handle();
    const request = context.switchToHttp().getRequest<Req>();
    const identity = request[AUTH_IDENTITY_KEY];
    if (!identity) return next.handle();
    // Decided once, before the action runs: afterwards a price no longer looks changed.
    return from(this.check(request, identity, rule)).pipe(
      switchMap((needed) =>
        next.handle().pipe(tap({ next: () => void (needed ? this.alertOwner(request, identity, rule).catch(() => undefined) : undefined) })),
      ),
    );
  }

  /** True when the action needed confirming (and was confirmed); throws 428 when it needs it and wasn't. */
  private async check(request: Req, identity: Identity, rule: { action: ConfirmAction } & ConfirmOptions) {
    if (rule.when && !(await rule.when(request, this.db))) return false;
    if (await this.lock.confirmedRecently(identity)) return true;
    throw new ApiError("CONFIRM_ITS_YOU", "Confirm it's you to do this.", 428, [{ field: "action", message: rule.action }]);
  }

  /** The owner hears of it, unless they did it themselves. Books and groups have no owner to tell. */
  private async alertOwner(request: Req, identity: Identity, rule: { action: ConfirmAction } & ConfirmOptions) {
    const tenant = request[TENANT_CONTEXT_KEY];
    if (!tenant || rule.alert === false || tenant.role === "OWNER") return;
    const owners = await this.db
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenant.tenantId), inArray(memberships.role, ["OWNER"]), eq(memberships.status, "ACTIVE")));
    const [actor] = await this.db.select({ name: users.displayName }).from(users).where(eq(users.id, identity.userId)).limit(1);
    await this.notifications.notify(
      this.db,
      tenant.tenantId,
      owners.map((row) => row.id),
      { kind: "owner.alert", saleId: null, actorName: actor?.name ?? null, data: { action: rule.action, href: rule.href?.(request) ?? null }, except: tenant.membershipId },
    );
  }
}

const UUID = /^[0-9a-f-]{36}$/i;
const sameText = (saved: string | bigint | null, sent: unknown) => (saved === null ? sent === null || sent === undefined || sent === "" : String(saved) === String(sent ?? ""));

/** A product's selling price or cost is changing (7f), not only its name or photo. */
export async function priceChanges(request: Req, db: AppDatabase) {
  const tenant = request[TENANT_CONTEXT_KEY];
  const id = String(request.params.id ?? "");
  const body = (request.body ?? {}) as Record<string, unknown>;
  if (!tenant || !UUID.test(id)) return false;
  const [row] = await db
    .select({ price: products.priceMinor, cost: products.defaultCostMinor })
    .from(products)
    .where(and(eq(products.tenantId, tenant.tenantId), eq(products.id, id)))
    .limit(1);
  if (!row) return false;
  return ("priceMinor" in body && !sameText(row.price, body.priceMinor)) || ("defaultCostMinor" in body && !sameText(row.cost, body.defaultCostMinor));
}

/**
 * The words on receipts and invoices are changing. They carry the account to pay into, so changing them could send
 * customers' money elsewhere.
 */
export async function changesPaymentWords(request: Req, db: AppDatabase) {
  const tenant = request[TENANT_CONTEXT_KEY];
  const body = (request.body ?? {}) as Record<string, unknown>;
  if (!tenant) return false;
  const [row] = await db
    .select({ receipt: organizations.receiptMessage, invoice: organizations.invoiceMessage, terms: organizations.documentTerms })
    .from(organizations)
    .where(eq(organizations.id, tenant.tenantId))
    .limit(1);
  if (!row) return false;
  const changed = (key: string, saved: string | null) => key in body && !sameText((saved ?? "").trim() || null, typeof body[key] === "string" ? (body[key] as string).trim() || null : body[key]);
  return changed("receiptMessage", row.receipt) || changed("invoiceMessage", row.invoice) || changed("documentTerms", row.terms);
}
