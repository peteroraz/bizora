import { Inject, Injectable } from "@nestjs/common";
import { hashPassword, verifyPassword } from "@bizora/auth";
import { publicWebOrigin, type AppEnv } from "@bizora/config/env";
import {
  passkeyFinishSchema,
  passkeyStartSchema,
  personalLockSchema,
  SCREEN_LOCK,
  screenLockRuleSchema,
  setUnlockPinSchema,
  unlockSchema,
  type ScreenLockStatus,
  type UnlockMethod,
} from "@bizora/contracts";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { and, eq, isNull, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase } from "../../db/database.js";
import { organizations, signInLocks, staffCredentials, userPasskeys, userUnlockPins, users } from "../../db/schema.js";
import { APP_ENV, DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import type { SessionService } from "../identity/session.service.js";

type Identity = Awaited<ReturnType<SessionService["requireIdentity"]>>;
type Meta = { correlationId: string; ip: string | null; userAgent: string | null };

const MINUTE = 60_000;
const CHALLENGE_MS = 5 * MINUTE;

/**
 * The Bukzora screen lock (ADR-125). The lock is kept per sign-in, so every renewed pass of that sign-in is locked
 * too, and the API refuses everything but opening it while it is locked (SessionService.requireIdentity). The phone
 * shows the lock screen; this decides whether it may open.
 */
@Injectable()
export class ScreenLockService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async status(identity: Identity): Promise<ScreenLockStatus> {
    const [user, row, rule, pin, passkeys] = await Promise.all([
      this.user(identity.userId),
      this.row(identity),
      this.rule(identity),
      this.pinOf(identity.userId),
      this.passkeysOf(identity.userId),
    ]);
    return {
      user: { id: user.id, displayName: user.displayName },
      applies: !identity.session.deviceId,
      locked: Boolean(row?.lockedAt),
      minutes: rule.minutes,
      setBy: rule.setBy,
      method: rule.method,
      hasPin: Boolean(pin),
      hasPassword: Boolean(user.passwordHash),
      passkeys: passkeys.map((key) => ({ id: key.id, credentialId: key.credentialId, label: key.label, createdAt: key.createdAt.toISOString(), lastUsedAt: key.lastUsedAt?.toISOString() ?? null })),
      triesLeft: Math.max(0, SCREEN_LOCK.tries - (row?.failures ?? 0)),
      fresh: await this.isFresh(identity, row),
      signedInAt: (row?.signedInAt ?? (await this.signedInAt(identity.session.familyId))).toISOString(),
      shopPhone: Boolean(identity.session.deviceId),
    };
  }

  /**
   * "Confirm it's you" (ADR-126): the lock was opened, or the person confirmed or signed in (a staff PIN sign-in on a
   * shop phone), in the last 2 minutes. One confirmation covers a short burst, such as approving three counts.
   */
  async confirmedRecently(identity: Identity) {
    const row = await this.row(identity);
    const now = Date.now();
    const window = SCREEN_LOCK.confirmMinutes * MINUTE;
    if (row?.openedAt && now - row.openedAt.getTime() <= window) return true;
    const began = row?.signedInAt ?? (await this.signedInAt(identity.session.familyId));
    return now - began.getTime() <= window;
  }

  /** The phone saw no tap for the business's minutes, or the person pressed Lock. Shop phones have their own lock. */
  async lock(identity: Identity, meta: Meta) {
    if (identity.session.deviceId) return { locked: false };
    await this.db.execute(sql`
      INSERT INTO sign_in_locks (family_id, user_id, signed_in_at, locked_at)
      VALUES (${identity.session.familyId}, ${identity.userId}, ${at(await this.signedInAt(identity.session.familyId))}, now())
      ON CONFLICT (family_id) DO UPDATE SET locked_at = coalesce(sign_in_locks.locked_at, now()), updated_at = now()`);
    await this.record(identity, "identity.screen_locked", {}, meta);
    return { locked: true };
  }

  /** A fingerprint or face request to open the lock (or to confirm it's them): one challenge, for 5 minutes. */
  async unlockOptions(identity: Identity) {
    const rule = await this.rule(identity);
    if (rule.method === "pin") throw new ApiError("UNLOCK_METHOD", "This business opens the lock with a Bukzora PIN.", 403);
    const keys = await this.passkeysOf(identity.userId);
    if (keys.length === 0) throw new ApiError("NO_PASSKEY", "Fingerprint or face is not set up for you yet.", 404);
    const options = await generateAuthenticationOptions({
      rpID: this.rpId(),
      userVerification: "required",
      timeout: SCREEN_LOCK.passkeyTimeoutMs,
      allowCredentials: keys.map((key) => ({ id: key.credentialId, transports: transportsOf(key.transports) })),
    });
    await this.saveChallenge(identity, options.challenge);
    return options;
  }

  /**
   * Opens the lock, or confirms it's them when it isn't locked. Wrong PINs and passwords count; after 5 in a row the
   * sign-in ends and they sign in again. The business's rule decides between fingerprint and PIN; a password always
   * works, so a phone with no fingerprint reader never shuts anyone out of their work.
   */
  async unlock(identity: Identity, raw: unknown, meta: Meta) {
    const input = unlockSchema.parse(raw);
    // A shop phone is shared: whoever is signed in confirms with their own staff PIN, and only that (ADR-126).
    const shopPhone = Boolean(identity.session.deviceId);
    if (shopPhone !== (input.way === "staff_pin")) {
      throw new ApiError("UNLOCK_METHOD", shopPhone ? "On a shop phone, type your staff PIN." : "Use your fingerprint, face, Bukzora PIN or password.", 403);
    }
    const rule = await this.rule(identity);
    if (input.way === "pin" && rule.method === "passkey") throw new ApiError("UNLOCK_METHOD", "This business opens the lock with fingerprint or face, or your password.", 403);
    if (input.way === "passkey" && rule.method === "pin") throw new ApiError("UNLOCK_METHOD", "This business opens the lock with a Bukzora PIN, or your password.", 403);
    const row = await this.row(identity);

    let right = false;
    if (input.way === "staff_pin") {
      const [credential] = identity.session.membershipId
        ? await this.db.select({ pinHash: staffCredentials.pinHash }).from(staffCredentials).where(eq(staffCredentials.membershipId, identity.session.membershipId)).limit(1)
        : [];
      if (!credential) throw new ApiError("NO_PIN", "You have no staff PIN. Ask the owner to set one.", 404);
      right = await verifyPassword(credential.pinHash, input.pin).catch(() => false);
    } else if (input.way === "pin") {
      const pin = await this.pinOf(identity.userId);
      if (!pin) throw new ApiError("NO_PIN", "You have no Bukzora PIN yet. Use your password.", 404);
      right = await verifyPassword(pin.pinHash, input.pin).catch(() => false);
    } else if (input.way === "password") {
      const user = await this.user(identity.userId);
      if (!user.passwordHash) throw new ApiError("NO_PASSWORD", "You sign in with Google, so there is no password to type. Sign in again.", 404);
      right = await verifyPassword(user.passwordHash, input.password).catch(() => false);
    } else {
      right = await this.passkeyAnswer(identity, row, input.response);
    }

    if (!right) {
      const failures = (row?.failures ?? 0) + 1;
      await this.db.execute(sql`
        INSERT INTO sign_in_locks (family_id, user_id, signed_in_at, failures) VALUES (${identity.session.familyId}, ${identity.userId}, ${at(await this.signedInAt(identity.session.familyId))}, 1)
        ON CONFLICT (family_id) DO UPDATE SET failures = sign_in_locks.failures + 1, challenge = NULL, updated_at = now()`);
      await this.record(identity, "identity.screen_unlock_failed", { way: input.way, failures }, meta);
      if (failures >= SCREEN_LOCK.tries) {
        // Too many wrong tries: the sign-in ends, everywhere it renewed to.
        await this.db.execute(sql`UPDATE sessions SET revoked_at = now() WHERE family_id = ${identity.session.familyId} AND revoked_at IS NULL`);
        throw new ApiError("TOO_MANY_TRIES", "Too many wrong tries. Sign in again.", 401);
      }
      const left = SCREEN_LOCK.tries - failures;
      const what = input.way === "passkey" ? "That fingerprint or face didn't match." : input.way === "password" ? "That password is wrong." : "That PIN is wrong.";
      throw new ApiError("WRONG_UNLOCK", `${what} ${left === 1 ? "1 try" : `${left} tries`} left.`, 400);
    }
    const wasLocked = Boolean(row?.lockedAt);
    await this.db.execute(sql`
      INSERT INTO sign_in_locks (family_id, user_id, signed_in_at, opened_at) VALUES (${identity.session.familyId}, ${identity.userId}, ${at(await this.signedInAt(identity.session.familyId))}, now())
      ON CONFLICT (family_id) DO UPDATE SET locked_at = NULL, failures = 0, opened_at = now(), challenge = NULL, challenge_expires_at = NULL, updated_at = now()`);
    await this.record(identity, wasLocked ? "identity.screen_unlocked" : "identity.confirmed_its_me", { way: input.way }, meta);
    return { locked: false };
  }

  async setPin(identity: Identity, raw: unknown, meta: Meta) {
    const input = setUnlockPinSchema.parse(raw);
    await this.proof(identity, input.password);
    const pinHash = await hashPassword(input.pin);
    await this.db
      .insert(userUnlockPins)
      .values({ userId: identity.userId, pinHash })
      .onConflictDoUpdate({ target: userUnlockPins.userId, set: { pinHash, updatedAt: new Date() } });
    await this.record(identity, "identity.unlock_pin_set", {}, meta);
    return this.status(identity);
  }

  async removePin(identity: Identity, raw: unknown, meta: Meta) {
    await this.proof(identity, passkeyStartSchema.parse(raw ?? {}).password);
    await this.db.delete(userUnlockPins).where(eq(userUnlockPins.userId, identity.userId));
    await this.record(identity, "identity.unlock_pin_removed", {}, meta);
    return this.status(identity);
  }

  /** Starts setting up fingerprint or face on this phone or computer. */
  async passkeyStart(identity: Identity, raw: unknown) {
    await this.proof(identity, passkeyStartSchema.parse(raw ?? {}).password);
    const user = await this.user(identity.userId);
    const keys = await this.passkeysOf(identity.userId);
    const options = await generateRegistrationOptions({
      rpName: "Bukzora",
      rpID: this.rpId(),
      userID: new TextEncoder().encode(identity.userId),
      userName: user.email ?? user.username ?? user.displayName,
      userDisplayName: user.displayName,
      attestationType: "none",
      timeout: SCREEN_LOCK.passkeyTimeoutMs,
      excludeCredentials: keys.map((key) => ({ id: key.credentialId, transports: transportsOf(key.transports) })),
      authenticatorSelection: { residentKey: "preferred", userVerification: "required", authenticatorAttachment: "platform" },
    });
    await this.saveChallenge(identity, options.challenge);
    return options;
  }

  async passkeyFinish(identity: Identity, raw: unknown, meta: Meta) {
    const input = passkeyFinishSchema.parse(raw);
    const row = await this.row(identity);
    const challenge = liveChallenge(row);
    if (!challenge) throw new ApiError("CHALLENGE_EXPIRED", "That took too long. Try again.", 400);
    const verified = await verifyRegistrationResponse({
      response: input.response as unknown as RegistrationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: this.origins(),
      expectedRPID: this.rpId(),
      requireUserVerification: true,
    }).catch(() => null);
    await this.clearChallenge(identity);
    if (!verified?.verified || !verified.registrationInfo) throw new ApiError("PASSKEY_REFUSED", "Fingerprint or face wasn't set up. Try again.", 400);
    const { credential } = verified.registrationInfo;
    const id = newId();
    await this.db.insert(userPasskeys).values({
      id,
      userId: identity.userId,
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports?.join(",") ?? null,
      label: input.label,
    });
    // Setting it up proves it's them, like opening the lock.
    await this.db.execute(sql`UPDATE sign_in_locks SET opened_at = now(), updated_at = now() WHERE family_id = ${identity.session.familyId}`);
    await this.record(identity, "identity.passkey_added", { passkeyId: id, label: input.label }, meta);
    return this.status(identity);
  }

  async removePasskey(identity: Identity, id: string, raw: unknown, meta: Meta) {
    await this.proof(identity, passkeyStartSchema.parse(raw ?? {}).password);
    const [removed] = await this.db
      .update(userPasskeys)
      .set({ removedAt: new Date() })
      .where(and(eq(userPasskeys.id, id), eq(userPasskeys.userId, identity.userId), isNull(userPasskeys.removedAt)))
      .returning({ id: userPasskeys.id });
    if (!removed) throw new ApiError("NOT_FOUND", "That fingerprint or face was not found.", 404);
    await this.record(identity, "identity.passkey_removed", { passkeyId: id }, meta);
    return this.status(identity);
  }

  /** The person's own minutes, for sign-ins with no business (My Books). */
  async setPersonalMinutes(identity: Identity, raw: unknown, meta: Meta) {
    const { minutes } = personalLockSchema.parse(raw);
    await this.db.update(users).set({ screenLockMinutes: minutes }).where(eq(users.id, identity.userId));
    await this.record(identity, "identity.screen_lock_minutes", { minutes }, meta);
    return this.status(identity);
  }

  /** The business's rule, set by the owner or an administrator. */
  async setRule(tenantId: string, actorUserId: string, raw: unknown, meta: Meta & { businessId: string | null; branchId: string | null }) {
    const input = screenLockRuleSchema.parse(raw);
    const [before] = await this.db.select({ minutes: organizations.screenLockMinutes, method: organizations.unlockMethod }).from(organizations).where(eq(organizations.id, tenantId)).limit(1);
    await this.db.update(organizations).set({ screenLockMinutes: input.minutes, unlockMethod: input.method }).where(eq(organizations.id, tenantId));
    await this.audit.record({
      tenantId,
      actorUserId,
      action: "organization.screen_lock_rule",
      entityType: "organization",
      entityId: tenantId,
      correlationId: meta.correlationId,
      businessId: meta.businessId,
      branchId: meta.branchId,
      metadata: { before, after: input },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return input;
  }

  async ruleOf(tenantId: string) {
    const [row] = await this.db.select({ minutes: organizations.screenLockMinutes, method: organizations.unlockMethod }).from(organizations).where(eq(organizations.id, tenantId)).limit(1);
    return { minutes: row?.minutes ?? SCREEN_LOCK.defaultMinutes, method: (row?.method ?? "any") as UnlockMethod };
  }

  // ---

  /**
   * Setting up or changing what opens the lock needs proof it's them: a sign-in in the last 10 minutes, the lock
   * opened in the last 5, or their password now. Someone who finds an open phone can't set their own PIN on it.
   */
  private async proof(identity: Identity, password: string | undefined) {
    if (await this.isFresh(identity, await this.row(identity))) return;
    const user = await this.user(identity.userId);
    if (password && user.passwordHash && (await verifyPassword(user.passwordHash, password).catch(() => false))) return;
    throw new ApiError("CONFIRM_NEEDED", user.passwordHash ? (password ? "That password is wrong." : "Type your password to do this.") : "Sign in again to do this.", 403);
  }

  private async isFresh(identity: Identity, row: typeof signInLocks.$inferSelect | undefined) {
    const now = Date.now();
    if (row?.openedAt && now - row.openedAt.getTime() <= SCREEN_LOCK.freshOpenMinutes * MINUTE) return true;
    const began = row?.signedInAt ?? (await this.signedInAt(identity.session.familyId));
    return now - began.getTime() <= SCREEN_LOCK.freshSignInMinutes * MINUTE;
  }

  private async passkeyAnswer(identity: Identity, row: typeof signInLocks.$inferSelect | undefined, raw: Record<string, unknown>) {
    const response = raw as unknown as AuthenticationResponseJSON;
    const challenge = liveChallenge(row);
    if (!challenge) throw new ApiError("CHALLENGE_EXPIRED", "That took too long. Try again.", 400);
    const [key] = await this.db
      .select()
      .from(userPasskeys)
      .where(and(eq(userPasskeys.userId, identity.userId), eq(userPasskeys.credentialId, String(response.id ?? "")), isNull(userPasskeys.removedAt)))
      .limit(1);
    if (!key) return false;
    const verified = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: this.origins(),
      expectedRPID: this.rpId(),
      requireUserVerification: true,
      credential: { id: key.credentialId, publicKey: new Uint8Array(key.publicKey), counter: key.counter, transports: transportsOf(key.transports) },
    }).catch(() => null);
    if (!verified?.verified) return false;
    await this.db.update(userPasskeys).set({ counter: verified.authenticationInfo.newCounter, lastUsedAt: new Date() }).where(eq(userPasskeys.id, key.id));
    return true;
  }

  private async rule(identity: Identity): Promise<{ minutes: number; method: UnlockMethod; setBy: "business" | "person" }> {
    if (identity.session.tenantId) return { ...(await this.ruleOf(identity.session.tenantId)), setBy: "business" };
    const user = await this.user(identity.userId);
    return { minutes: user.screenLockMinutes ?? SCREEN_LOCK.defaultMinutes, method: "any", setBy: "person" };
  }

  private async user(userId: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new ApiError("UNAUTHENTICATED", "User was not found.", 401);
    return user;
  }

  private async row(identity: Identity) {
    const [row] = await this.db.select().from(signInLocks).where(eq(signInLocks.familyId, identity.session.familyId)).limit(1);
    return row;
  }

  private async pinOf(userId: string) {
    const [pin] = await this.db.select().from(userUnlockPins).where(eq(userUnlockPins.userId, userId)).limit(1);
    return pin;
  }

  private passkeysOf(userId: string) {
    return this.db.select().from(userPasskeys).where(and(eq(userPasskeys.userId, userId), isNull(userPasskeys.removedAt))).orderBy(userPasskeys.createdAt);
  }

  /** When the sign-in began: its first session's time (a sign-in carried into a workspace keeps the first one). */
  private async signedInAt(familyId: string): Promise<Date> {
    const [row] = await this.db.execute<{ at: string | null }>(sql`
      SELECT coalesce((SELECT signed_in_at FROM sign_in_locks WHERE family_id = ${familyId}), (SELECT min(created_at) FROM sessions WHERE family_id = ${familyId}))::text AS at`).then((result) => (Array.isArray(result) ? result : ((result as { rows?: { at: string | null }[] }).rows ?? [])));
    return row?.at ? new Date(row.at.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")) : new Date();
  }

  private async saveChallenge(identity: Identity, challenge: string) {
    const expires = new Date(Date.now() + CHALLENGE_MS);
    await this.db.execute(sql`
      INSERT INTO sign_in_locks (family_id, user_id, signed_in_at, challenge, challenge_expires_at)
      VALUES (${identity.session.familyId}, ${identity.userId}, ${at(await this.signedInAt(identity.session.familyId))}, ${challenge}, ${at(expires)})
      ON CONFLICT (family_id) DO UPDATE SET challenge = EXCLUDED.challenge, challenge_expires_at = EXCLUDED.challenge_expires_at, updated_at = now()`);
  }

  private async clearChallenge(identity: Identity) {
    await this.db.update(signInLocks).set({ challenge: null, challengeExpiresAt: null }).where(eq(signInLocks.familyId, identity.session.familyId));
  }

  /** Fingerprint and face belong to the web address people use, so they keep working with the app and the browser. */
  private rpId() {
    return new URL(publicWebOrigin(this.env)).hostname;
  }

  private origins() {
    return [...new Set([this.env.WEB_ORIGIN, publicWebOrigin(this.env)].map((origin) => origin.replace(/\/$/, "")))];
  }

  private async record(identity: Identity, action: string, metadata: Record<string, unknown>, meta: Meta) {
    await this.audit.record({
      tenantId: identity.session.tenantId,
      actorUserId: identity.userId,
      action,
      entityType: "user",
      entityId: identity.userId,
      correlationId: meta.correlationId,
      businessId: identity.session.businessId,
      branchId: identity.session.branchId,
      metadata: { ...metadata, signIn: identity.session.familyId },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }
}

/** A time for a raw query, as text the database reads: the Postgres driver won't take a JavaScript Date there. */
function at(date: Date) {
  return sql`${date.toISOString()}::timestamptz`;
}

function liveChallenge(row: typeof signInLocks.$inferSelect | undefined) {
  if (!row?.challenge || !row.challengeExpiresAt || row.challengeExpiresAt.getTime() < Date.now()) return null;
  return row.challenge;
}

function transportsOf(value: string | null) {
  return value ? (value.split(",") as AuthenticatorTransportFuture[]) : undefined;
}
