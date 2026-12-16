import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { spacePermissionsFor, type SpacePermission, type SpaceRole } from "@bizora/contracts";
import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import { ApiError } from "../../common/errors.js";
import type { AppDatabase } from "../../db/database.js";
import { spaceMembers, spaces, users } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { AUTH_IDENTITY_KEY } from "../identity/session.guard.js";
import { SessionService } from "../identity/session.service.js";
import { SPACE_CONTEXT_KEY, SPACE_PERMISSION_KEY, type SpaceContext } from "./space-context.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Not a member and no such space get the same answer, so space ids can't be probed. */
export const spaceNotFound = () => new ApiError("SPACE_NOT_FOUND", "This book or group was not found.", 404);

/** Refuses sign-ins that may not reach personal or group money at all: shop phones and shop staff. */
export async function assertPersonSignIn(db: AppDatabase, identity: Awaited<ReturnType<SessionService["requireIdentity"]>>) {
  if (identity.session.deviceId) {
    throw new ApiError("FORBIDDEN", "Books and groups can't be opened on a shop phone. Sign in with your own account.", 403);
  }
  const [user] = await db.select({ kind: users.kind }).from(users).where(eq(users.id, identity.userId)).limit(1);
  if (!user || user.kind !== "person") {
    throw new ApiError("FORBIDDEN", "Books and groups can't be opened on a shop phone. Sign in with your own account.", 403);
  }
}

/**
 * The space guard (ADR-107). On every request it checks, against the signed-in person from the server's session:
 * an active membership of the space in the URL, the space is not closed, and the role holds the route's permission.
 * Business routes keep TenantGuard; this guard never looks at a business.
 */
@Injectable()
export class SpaceGuard implements CanActivate {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(DB) private readonly db: AppDatabase,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<
      Request & { correlationId?: string; [SPACE_CONTEXT_KEY]?: SpaceContext; [AUTH_IDENTITY_KEY]?: unknown }
    >();
    const identity = await this.sessions.requireIdentity(request);
    request[AUTH_IDENTITY_KEY] = identity;
    await assertPersonSignIn(this.db, identity);

    const required = this.reflector.getAllAndOverride<SpacePermission | undefined>(SPACE_PERMISSION_KEY, [context.getHandler(), context.getClass()]);
    if (!required) throw new ApiError("FORBIDDEN", "You do not have permission to perform this action.", 403);

    const spaceId = request.params.spaceId;
    if (typeof spaceId !== "string" || !UUID.test(spaceId)) throw spaceNotFound();

    // The one cross-space read: the membership check, as the tables' owner, filtered by this person.
    const [row] = await this.db
      .select({
        spaceId: spaces.id,
        kind: spaces.kind,
        name: spaces.name,
        status: spaces.status,
        currency: spaces.currency,
        timeZone: spaces.timeZone,
        memberId: spaceMembers.id,
        role: spaceMembers.role,
      })
      .from(spaceMembers)
      .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
      .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, identity.userId), eq(spaceMembers.status, "active")))
      .limit(1);
    if (!row || row.status === "closed") throw spaceNotFound();

    const permissions = spacePermissionsFor(row.kind, row.role);
    if (!permissions.includes(required)) {
      throw new ApiError("SPACE_FORBIDDEN", "Your role here does not allow this.", 403);
    }
    request[SPACE_CONTEXT_KEY] = {
      userId: identity.userId,
      spaceId: row.spaceId,
      kind: row.kind,
      name: row.name,
      status: row.status,
      currency: row.currency,
      timeZone: row.timeZone,
      memberId: row.memberId,
      role: row.role as SpaceRole,
      permissions,
      correlationId: request.correlationId ?? "unknown",
      ip: request.ip ?? null,
      userAgent: typeof request.headers["user-agent"] === "string" ? request.headers["user-agent"].slice(0, 512) : null,
    };
    return true;
  }
}
