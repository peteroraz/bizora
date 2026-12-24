import { Inject, Injectable } from "@nestjs/common";
import {
  DEVICE_COOKIE,
  REFRESH_COOKIE,
  SESSION_COOKIE,
  newRefreshToken,
  readBearerToken,
  readCookieValue,
  sha256Hex,
  signAccessToken,
  verifyAccessToken,
  type AccessTokenClaims,
} from "@bizora/auth";
import type { AppEnv } from "@bizora/config/env";
import { ttlToMs } from "@bizora/config/env";
import type { Role } from "@bizora/contracts";
import { and, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import type { Request } from "express";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase } from "../../db/database.js";
import { sessions, shopDevices, signInLocks } from "../../db/schema.js";
import { APP_ENV, DB } from "../../tokens.js";

/** What a locked sign-in may still do (ADR-125): see the lock, open it, lock it, and sign out. */
const OPEN_WHILE_LOCKED = new Set([
  "GET /api/v1/auth/screen-lock",
  "POST /api/v1/auth/screen-lock/lock",
  "POST /api/v1/auth/screen-lock/unlock",
  "POST /api/v1/auth/screen-lock/unlock/options",
  "POST /api/v1/auth/logout",
]);
function openWhileLocked(request: Request) {
  return OPEN_WHILE_LOCKED.has(`${request.method} ${request.path.replace(/\/$/, "")}`);
}

/** How long a just-swapped refresh token is still accepted from the same live sign-in (ADR-026). */
export const REFRESH_REUSE_GRACE_MS = 30_000;

export type IssuedTokens = {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
};

@Injectable()
export class SessionService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  async issue(input: {
    userId: string;
    tenantId: string | null;
    membershipId: string | null;
    businessId: string | null;
    branchId: string | null;
    role?: Role;
    typ: "access" | "preauth";
    familyId?: string;
    userAgent?: string | null;
    ip?: string | null;
    /** Set for staff PIN sessions: the session only works together with that device's cookie. */
    deviceId?: string | null;
    /**
     * The sign-in (session family) this one goes on from, when someone moves into a workspace. It is a new family, so a
     * late request from the old page can't end it, but the screen lock carries over (ADR-125): when the sign-in began,
     * when it was last opened, and whether it is locked.
     */
    continuesFrom?: string | null;
  }): Promise<IssuedTokens> {
    const sessionId = newId();
    const familyId = input.familyId ?? newId();
    const refreshToken = newRefreshToken();
    const expiresAt = new Date(Date.now() + this.refreshTtlMs(input.deviceId ?? null));
    await this.db.insert(sessions).values({
      id: sessionId,
      userId: input.userId,
      tenantId: input.tenantId,
      membershipId: input.membershipId,
      businessId: input.businessId,
      branchId: input.branchId,
      refreshTokenHash: sha256Hex(refreshToken),
      familyId,
      expiresAt,
      userAgent: input.userAgent ?? null,
      ip: input.ip ?? null,
      deviceId: input.deviceId ?? null,
    });
    if (input.continuesFrom) await this.carryLock(input.continuesFrom, familyId, input.userId);
    const accessToken = await signAccessToken(
      {
        sub: input.userId,
        sid: sessionId,
        typ: input.typ,
        org: input.tenantId ?? undefined,
        mid: input.membershipId ?? undefined,
        bid: input.businessId,
        br: input.branchId,
      },
      this.env.JWT_SECRET,
      this.env.JWT_ACCESS_TTL,
    );
    return { sessionId, accessToken, refreshToken };
  }

  /** The screen lock of one sign-in, given to the sign-in it goes on as (ADR-125). */
  private async carryLock(fromFamily: string, toFamily: string, userId: string) {
    await this.db.execute(sql`
      INSERT INTO sign_in_locks (family_id, user_id, signed_in_at, locked_at, failures, opened_at)
      SELECT ${toFamily}::uuid, ${userId}::uuid,
        coalesce(l.signed_in_at, (SELECT min(s.created_at) FROM sessions s WHERE s.family_id = ${fromFamily}::uuid), now()),
        l.locked_at, coalesce(l.failures, 0), l.opened_at
      FROM (SELECT 1) one LEFT JOIN sign_in_locks l ON l.family_id = ${fromFamily}::uuid
      ON CONFLICT (family_id) DO NOTHING`);
  }

  /** Live sessions, one per sign-in: renewals and their brief siblings share a family, so only the newest shows. */
  async listActive(userId: string) {
    const rows = await this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .orderBy(desc(sessions.createdAt));
    const seen = new Set<string>();
    return rows.filter((row) => (seen.has(row.familyId) ? false : (seen.add(row.familyId), true)));
  }

  /** When each of a person's sign-ins began: its first session, or, if it moved into a workspace, the first one before that (ADR-125). */
  async beganAt(userId: string) {
    const rows = await this.db.execute<{ family_id: string; began: string }>(sql`
      SELECT s.family_id::text, coalesce(min(l.signed_in_at), min(s.created_at))::text AS began
      FROM sessions s LEFT JOIN sign_in_locks l ON l.family_id = s.family_id
      WHERE s.user_id = ${userId} GROUP BY s.family_id`);
    const list = (Array.isArray(rows) ? rows : ((rows as { rows?: { family_id: string; began: string }[] }).rows ?? [])) as { family_id: string; began: string }[];
    return new Map(list.map((row) => [row.family_id, new Date(row.began.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"))]));
  }

  /** Signs a person out of one workspace only, so a new shop or job takes effect cleanly (ADR-077). */
  async revokeInTenant(tenantId: string, userId: string) {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.tenantId, tenantId), eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  async revokeAllForUser(userId: string) {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  /** Signs out every other sign-in. The current one is kept whole, including a sibling made in the renewal grace. */
  async revokeOthers(userId: string, sessionId: string) {
    const familyId = await this.familyOf(sessionId, userId);
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.userId, userId),
          isNull(sessions.revokedAt),
          familyId ? ne(sessions.familyId, familyId) : ne(sessions.id, sessionId),
        ),
      );
  }

  /** Revoke every live session created on a shop device (device revoked or suspended). */
  async revokeAllForDevice(deviceId: string) {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.deviceId, deviceId), isNull(sessions.revokedAt)));
  }

  /** Sign out: ends the whole sign-in, so a sibling made in the renewal grace cannot outlive it. */
  async revoke(sessionId: string, userId: string) {
    const familyId = await this.familyOf(sessionId, userId);
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.userId, userId),
          isNull(sessions.revokedAt),
          familyId ? eq(sessions.familyId, familyId) : eq(sessions.id, sessionId),
        ),
      );
  }

  /**
   * Swaps a refresh token for a new pair (rotation). Presenting a token that was already swapped normally means it
   * was stolen, so the whole sign-in is ended. The one exception is a duplicate within a few seconds of the swap
   * while the sign-in is still live: one browser sends several requests at once when its pass runs out (ADR-026).
   */
  async refresh(
    rawToken: string,
    meta?: { userAgent?: string | null; ip?: string | null; deviceToken?: string | null },
  ): Promise<IssuedTokens> {
    const hash = sha256Hex(rawToken);
    const [current] = await this.db.select().from(sessions).where(eq(sessions.refreshTokenHash, hash)).limit(1);
    if (!current) {
      throw new ApiError("UNAUTHENTICATED", "Refresh token is invalid.", 401);
    }
    if (current.deviceId) {
      await this.assertDeviceBinding(current.deviceId, current.tenantId, meta?.deviceToken ?? null);
    }
    if (current.revokedAt) {
      if (await this.withinRenewalGrace(current)) return this.mint(this.db, current, meta);
      await this.revokeFamily(current.familyId);
      throw new ApiError("UNAUTHENTICATED", "Refresh token reuse detected.", 401);
    }
    if (current.expiresAt.getTime() < Date.now()) {
      throw new ApiError("UNAUTHENTICATED", "Refresh token has expired.", 401);
    }

    const sessionId = newId();
    const issued = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(sessions)
        .set({ revokedAt: new Date(), replacedBy: sessionId })
        .where(and(eq(sessions.id, current.id), eq(sessions.userId, current.userId), isNull(sessions.revokedAt)))
        .returning();
      if (!row) {
        return null;
      }
      return this.mint(tx, current, meta, sessionId);
    });
    if (issued) return issued;
    // Another request swapped this token a moment ago.
    const [latest] = await this.db.select().from(sessions).where(eq(sessions.id, current.id)).limit(1);
    if (latest && (await this.withinRenewalGrace(latest))) return this.mint(this.db, latest, meta);
    await this.revokeFamily(current.familyId);
    throw new ApiError("UNAUTHENTICATED", "Refresh token reuse detected.", 401);
  }

  /** A swapped token presented again within the grace, while its sign-in still has a live session. */
  private async withinRenewalGrace(row: typeof sessions.$inferSelect) {
    if (!row.replacedBy || !row.revokedAt || Date.now() - row.revokedAt.getTime() > REFRESH_REUSE_GRACE_MS) return false;
    const [live] = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.familyId, row.familyId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .limit(1);
    return Boolean(live);
  }

  /** A new session in the same sign-in. Where it was signed in from stays the first sign-in's, not the web server's. */
  private async mint(
    executor: Pick<AppDatabase, "insert">,
    from: typeof sessions.$inferSelect,
    meta?: { userAgent?: string | null; ip?: string | null },
    sessionId: string = newId(),
  ): Promise<IssuedTokens> {
    const refreshToken = newRefreshToken();
    await executor.insert(sessions).values({
      id: sessionId,
      userId: from.userId,
      tenantId: from.tenantId,
      membershipId: from.membershipId,
      businessId: from.businessId,
      branchId: from.branchId,
      refreshTokenHash: sha256Hex(refreshToken),
      familyId: from.familyId,
      expiresAt: new Date(Date.now() + this.refreshTtlMs(from.deviceId)),
      userAgent: from.userAgent ?? meta?.userAgent ?? null,
      ip: from.ip ?? meta?.ip ?? null,
      deviceId: from.deviceId,
    });
    const accessToken = await signAccessToken(
      {
        sub: from.userId,
        sid: sessionId,
        typ: from.membershipId ? "access" : "preauth",
        org: from.tenantId ?? undefined,
        mid: from.membershipId ?? undefined,
        bid: from.businessId,
        br: from.branchId,
      },
      this.env.JWT_SECRET,
      this.env.JWT_ACCESS_TTL,
    );
    return { sessionId, accessToken, refreshToken };
  }

  private async revokeFamily(familyId: string) {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.familyId, familyId), isNull(sessions.revokedAt)));
  }

  async familyOf(sessionId: string, userId: string) {
    const [row] = await this.db
      .select({ familyId: sessions.familyId })
      .from(sessions)
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
      .limit(1);
    return row?.familyId ?? null;
  }

  async requireIdentity(request: Request) {
    const token = this.readAccessToken(request);
    if (!token) {
      throw new ApiError("UNAUTHENTICATED", "Authentication is required.", 401);
    }
    let claims: AccessTokenClaims;
    try {
      claims = await verifyAccessToken(token, this.env.JWT_SECRET);
    } catch {
      throw new ApiError("UNAUTHENTICATED", "Session is invalid or expired.", 401);
    }
    const [session] = await this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, claims.sid), eq(sessions.userId, claims.sub)))
      .limit(1);
    if (!session || session.revokedAt) {
      throw new ApiError("UNAUTHENTICATED", "Session is no longer valid.", 401);
    }
    if (session.deviceId) {
      await this.assertDeviceBinding(session.deviceId, session.tenantId, this.readDeviceToken(request));
    } else if (!openWhileLocked(request)) {
      // ADR-125: while the screen is locked, the sign-in can only open the lock or sign out.
      const [lock] = await this.db
        .select({ lockedAt: signInLocks.lockedAt })
        .from(signInLocks)
        .where(eq(signInLocks.familyId, session.familyId))
        .limit(1);
      if (lock?.lockedAt) throw new ApiError("SCREEN_LOCKED", "Bukzora is locked. Open it with your fingerprint, face, PIN or password.", 423);
    }
    return { claims, userId: claims.sub, sessionId: session.id, session };
  }

  /**
   * A staff PIN session is only valid on the shop device it was created on: the request must carry
   * that device's cookie, and the device must not be revoked or suspended.
   */
  async assertDeviceBinding(deviceId: string, tenantId: string | null, deviceToken: string | null) {
    if (!deviceToken || !tenantId) {
      throw new ApiError("UNAUTHENTICATED", "This session only works on its shop device.", 401);
    }
    const [device] = await this.db
      .select()
      .from(shopDevices)
      .where(and(eq(shopDevices.id, deviceId), eq(shopDevices.tenantId, tenantId)))
      .limit(1);
    if (!device || device.tokenHash !== sha256Hex(deviceToken) || device.revokedAt || device.suspendedAt) {
      throw new ApiError("UNAUTHENTICATED", "This shop device is no longer allowed.", 401);
    }
  }

  readDeviceToken(request: Request) {
    return readCookieValue(request.headers.cookie, DEVICE_COOKIE);
  }

  private refreshTtlMs(deviceId: string | null) {
    return ttlToMs(deviceId ? (this.env.STAFF_SESSION_TTL ?? "12h") : this.env.JWT_REFRESH_TTL);
  }

  readAccessToken(request: Request) {
    return (
      readBearerToken(request.headers.authorization) ?? readCookieValue(request.headers.cookie, SESSION_COOKIE)
    );
  }

  readRefreshToken(request: Request, bodyToken?: string) {
    return bodyToken ?? readCookieValue(request.headers.cookie, REFRESH_COOKIE);
  }
}
