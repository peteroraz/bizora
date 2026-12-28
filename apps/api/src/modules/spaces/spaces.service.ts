import { randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { sha256Hex } from "@bizora/auth";
import {
  SPACE_INVITE_DAYS,
  invitableRoles,
  rolesFor,
  spaceInviteRequestSchema,
  spaceInviteTokenSchema,
  spaceMemberChangeSchema,
  type SpaceKind,
  type SpaceRole,
} from "@bizora/contracts";
import { and, asc, desc, eq, isNull, ne } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { auditEvents, spaceInvites, spaceMembers, spaces, users } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import type { SpaceContext } from "./space-context.js";
import { AccountNotificationsService } from "./account-notifications.service.js";
import { SpaceDb } from "./space-db.js";

type Actor = { userId: string; correlationId: string; ip?: string | null; userAgent?: string | null };

const inviteGone = (code: "LINK_EXPIRED" | "LINK_REVOKED" | "LINK_ANSWERED", message: string) => new ApiError(code, message, 410);

/**
 * Spaces, their members and invite links (ADR-107). Work inside a space runs through SpaceDb, so row-level security
 * applies. Only three reads cross spaces, as the tables' owner and always filtered by the signed-in person or a token
 * hash: listing a person's spaces, the guard's membership check, and opening an invite.
 */
@Injectable()
export class SpacesService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(AccountNotificationsService) private readonly notifications: AccountNotificationsService,
  ) {}

  /** Makes a book or a group with its creator as owner. Called by My Books and Cooperatives (MB1, CO1). */
  async create(actor: Actor, input: { kind: SpaceKind; name: string; currency: string; timeZone: string }, setUp?: (tx: DbExecutor, spaceId: string) => Promise<void>) {
    const id = newId();
    const name = input.name.trim();
    if (!name || name.length > 120) throw new ApiError("VALIDATION_FAILED", "Give it a name of up to 120 letters.", 400);
    if (!/^[A-Z]{3}$/.test(input.currency)) throw new ApiError("VALIDATION_FAILED", "Choose a currency.", 400);
    await this.spaceDb.run(id, async (tx) => {
      await tx.insert(spaces).values({ id, kind: input.kind, name, currency: input.currency, timeZone: input.timeZone, ownerUserId: actor.userId });
      await tx.insert(spaceMembers).values({ id: newId(), spaceId: id, userId: actor.userId, role: "owner" });
      // The book's or group's own rows, in the same save: a space never exists half made.
      if (setUp) await setUp(tx, id);
    });
    await this.record(actor, id, "space.created", "space", id, { kind: input.kind });
    return { id, kind: input.kind, name, currency: input.currency, timeZone: input.timeZone, status: "active" as const, role: "owner" as SpaceRole };
  }

  /** The person's books and groups, for the switcher. */
  async listForUser(userId: string) {
    const rows = await this.db
      .select({ id: spaces.id, kind: spaces.kind, name: spaces.name, status: spaces.status, currency: spaces.currency, role: spaceMembers.role })
      .from(spaceMembers)
      .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
      .where(and(eq(spaceMembers.userId, userId), eq(spaceMembers.status, "active"), ne(spaces.status, "closed")))
      .orderBy(asc(spaces.kind), asc(spaces.name));
    return rows;
  }

  async members(space: SpaceContext) {
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const members = await tx
        .select({ id: spaceMembers.id, userId: spaceMembers.userId, role: spaceMembers.role, joinedAt: spaceMembers.joinedAt, displayName: users.displayName, email: users.email })
        .from(spaceMembers)
        .innerJoin(users, eq(users.id, spaceMembers.userId))
        .where(and(eq(spaceMembers.spaceId, space.spaceId), eq(spaceMembers.status, "active")))
        .orderBy(asc(spaceMembers.joinedAt));
      const invites = space.permissions.includes("space.members.manage")
        ? await tx
            .select({ id: spaceInvites.id, role: spaceInvites.role, email: spaceInvites.email, expiresAt: spaceInvites.expiresAt, createdAt: spaceInvites.createdAt })
            .from(spaceInvites)
            .where(and(eq(spaceInvites.spaceId, space.spaceId), isNull(spaceInvites.acceptedAt), isNull(spaceInvites.revokedAt)))
            .orderBy(desc(spaceInvites.createdAt))
        : [];
      const now = Date.now();
      return {
        members: members.map((member) => ({ ...member, joinedAt: member.joinedAt.toISOString(), you: member.userId === space.userId })),
        invites: invites.filter((invite) => invite.expiresAt.getTime() > now).map((invite) => ({ ...invite, expiresAt: invite.expiresAt.toISOString(), createdAt: invite.createdAt.toISOString() })),
      };
    });
  }

  /** Makes an invite link. The token is shown once; only its hash is kept. */
  async invite(space: SpaceContext, raw: unknown, options: { collectorsChecked?: boolean } = {}) {
    const input = spaceInviteRequestSchema.parse(raw ?? {});
    this.assertCollectorsChecked(space, input.role, options.collectorsChecked);
    if (!invitableRoles(space.kind).includes(input.role as SpaceRole)) {
      throw new ApiError("VALIDATION_FAILED", "Choose a role for this person.", 400, [{ field: "role", message: "Choose a role for this person." }]);
    }
    const token = randomBytes(32).toString("base64url");
    const id = newId();
    const expiresAt = new Date(Date.now() + SPACE_INVITE_DAYS * 86_400_000);
    await this.spaceDb.run(space.spaceId, (tx) =>
      tx.insert(spaceInvites).values({
        id,
        spaceId: space.spaceId,
        role: input.role,
        email: input.email?.toLowerCase() ?? null,
        tokenHash: sha256Hex(token),
        expiresAt,
        createdByUserId: space.userId,
      }),
    );
    await this.record(space, space.spaceId, "space.invite.created", "space_invite", id, { role: input.role, forEmail: Boolean(input.email) });
    return { id, token, role: input.role, email: input.email?.toLowerCase() ?? null, expiresAt: expiresAt.toISOString() };
  }

  async revokeInvite(space: SpaceContext, inviteId: string) {
    const revoked = await this.spaceDb.run(space.spaceId, (tx) =>
      tx
        .update(spaceInvites)
        .set({ revokedAt: new Date() })
        .where(and(eq(spaceInvites.id, inviteId), eq(spaceInvites.spaceId, space.spaceId), isNull(spaceInvites.acceptedAt), isNull(spaceInvites.revokedAt)))
        .returning({ id: spaceInvites.id }),
    );
    if (revoked.length === 0) throw new ApiError("NOT_FOUND", "That invite was not found or was already used.", 404);
    await this.record(space, space.spaceId, "space.invite.revoked", "space_invite", inviteId);
    return { id: inviteId, revoked: true };
  }

  /** What an invite is for, before the person accepts. Says nothing about the space's records. */
  async peekInvite(raw: unknown) {
    const invite = await this.openInvite(raw);
    const [space] = await this.db.select({ kind: spaces.kind, name: spaces.name }).from(spaces).where(eq(spaces.id, invite.spaceId)).limit(1);
    const [inviter] = await this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, invite.createdByUserId)).limit(1);
    if (!space) throw inviteGone("LINK_REVOKED", "This invite link no longer works.");
    return { kind: space.kind, name: space.name, role: invite.role, invitedBy: inviter?.displayName ?? null, forEmail: Boolean(invite.email), expiresAt: invite.expiresAt.toISOString() };
  }

  /** Accepting needs a person signed in; the space comes from the invite, never from the client. */
  async acceptInvite(actor: Actor, raw: unknown) {
    const invite = await this.openInvite(raw);
    const [user] = await this.db.select({ email: users.email }).from(users).where(eq(users.id, actor.userId)).limit(1);
    if (invite.email && invite.email !== user?.email?.toLowerCase()) {
      throw new ApiError("INVITE_EMAIL_MISMATCH", "This invite is for a different email. Sign in with the email it was sent to.", 403);
    }
    const result = await this.spaceDb.run(invite.spaceId, async (tx) => {
      // Someone already in (the owner checking the link they just sent): the link stays open for the person it's for.
      const [already] = await tx
        .select({ id: spaceMembers.id, role: spaceMembers.role })
        .from(spaceMembers)
        .where(and(eq(spaceMembers.spaceId, invite.spaceId), eq(spaceMembers.userId, actor.userId), eq(spaceMembers.status, "active")))
        .limit(1);
      if (already) return { memberId: already.id, role: already.role, already: true };
      const used = await tx
        .update(spaceInvites)
        .set({ acceptedAt: new Date(), acceptedByUserId: actor.userId })
        .where(and(eq(spaceInvites.id, invite.id), isNull(spaceInvites.acceptedAt), isNull(spaceInvites.revokedAt)))
        .returning({ id: spaceInvites.id });
      if (used.length === 0) throw inviteGone("LINK_ANSWERED", "This invite link was already used.");
      const [existing] = await tx.select().from(spaceMembers).where(and(eq(spaceMembers.spaceId, invite.spaceId), eq(spaceMembers.userId, actor.userId))).limit(1);
      if (existing) {
        // Someone removed earlier comes back with the role on this new invite.
        await tx.update(spaceMembers).set({ status: "active", role: invite.role, invitedByUserId: invite.createdByUserId, joinedAt: new Date(), removedAt: null, removedByUserId: null }).where(eq(spaceMembers.id, existing.id));
        return { memberId: existing.id, role: invite.role, already: false };
      }
      const memberId = newId();
      await tx.insert(spaceMembers).values({ id: memberId, spaceId: invite.spaceId, userId: actor.userId, role: invite.role, invitedByUserId: invite.createdByUserId });
      return { memberId, role: invite.role, already: false };
    });
    if (!result.already) {
      // The owners hear that someone joined (ADR-112).
      const [owners, [joiner]] = await Promise.all([
        this.spaceDb.run(invite.spaceId, (tx) =>
          tx.select({ userId: spaceMembers.userId }).from(spaceMembers).where(and(eq(spaceMembers.spaceId, invite.spaceId), eq(spaceMembers.role, "owner"), eq(spaceMembers.status, "active"))),
        ),
        this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, actor.userId)).limit(1),
      ]);
      await this.notifications.notify(this.db, {
        userIds: owners.map((owner) => owner.userId).filter((id) => id !== actor.userId),
        spaceId: invite.spaceId,
        kind: "space.joined",
        actorName: joiner?.displayName ?? null,
        data: { role: result.role, spaceKind: invite.spaceKind },
      });
    }
    await this.record(actor, invite.spaceId, "space.invite.accepted", "space_member", result.memberId, { role: result.role, already: result.already });
    return { spaceId: invite.spaceId, ...result };
  }

  async changeRole(space: SpaceContext, memberId: string, raw: unknown, options: { collectorsChecked?: boolean } = {}) {
    const input = spaceMemberChangeSchema.parse(raw ?? {});
    this.assertCollectorsChecked(space, input.role, options.collectorsChecked);
    if (!rolesFor(space.kind).includes(input.role as SpaceRole) || input.role === "member") {
      throw new ApiError("VALIDATION_FAILED", "Choose a role for this person.", 400, [{ field: "role", message: "Choose a role for this person." }]);
    }
    const changed = await this.spaceDb.run(space.spaceId, async (tx) => {
      const target = await this.activeMember(tx, space, memberId);
      if (target.role === input.role) return target;
      if (target.role === "owner") await this.assertAnotherOwner(tx, space, target.id);
      await tx.update(spaceMembers).set({ role: input.role }).where(eq(spaceMembers.id, target.id));
      return { ...target, from: target.role, role: input.role };
    });
    await this.record(space, space.spaceId, "space.member.role_changed", "space_member", memberId, { from: "from" in changed ? changed.from : changed.role, to: input.role });
    return { id: memberId, role: input.role };
  }

  /**
   * A group's collectors are limited by its plan band (ADR-132), which the group's officer routes check. Here they are
   * refused, so this general route can't add one past the limit.
   */
  private assertCollectorsChecked(space: SpaceContext, role: string, checked: boolean | undefined) {
    if (space.kind === "group" && role === "collector" && !checked) {
      throw new ApiError("VALIDATION_FAILED", "Add collectors from the group's Officers page.", 400, [{ field: "role", message: "Add collectors from the group's Officers page." }]);
    }
  }

  async remove(space: SpaceContext, memberId: string) {
    const removed = await this.spaceDb.run(space.spaceId, async (tx) => {
      const target = await this.activeMember(tx, space, memberId);
      if (target.role === "owner") await this.assertAnotherOwner(tx, space, target.id);
      await tx.update(spaceMembers).set({ status: "removed", removedAt: new Date(), removedByUserId: space.userId }).where(eq(spaceMembers.id, target.id));
      return target;
    });
    // The person removed is told, unless they removed themselves (ADR-112). The name goes with it: they can no longer open the space.
    if (removed.userId !== space.userId) {
      await this.notifications.notify(this.db, { userIds: [removed.userId], spaceId: space.spaceId, kind: "space.removed", data: { spaceName: space.name } });
    }
    await this.record(space, space.spaceId, "space.member.removed", "space_member", memberId);
    return { id: memberId, removed: true };
  }

  /** Leaves a shared book or a group. The owners hear of it; a last owner must make someone else owner first. */
  async leave(space: SpaceContext) {
    await this.spaceDb.run(space.spaceId, async (tx) => {
      if (space.role === "owner") await this.assertAnotherOwner(tx, space, space.memberId);
      await tx.update(spaceMembers).set({ status: "removed", removedAt: new Date(), removedByUserId: space.userId }).where(and(eq(spaceMembers.id, space.memberId), eq(spaceMembers.status, "active")));
    });
    await this.record(space, space.spaceId, "space.member.left", "space_member", space.memberId, { role: space.role });
    const [owners, [leaver]] = await Promise.all([
      this.spaceDb.run(space.spaceId, (tx) =>
        tx.select({ userId: spaceMembers.userId }).from(spaceMembers).where(and(eq(spaceMembers.spaceId, space.spaceId), eq(spaceMembers.role, "owner"), eq(spaceMembers.status, "active"))),
      ),
      this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, space.userId)).limit(1),
    ]);
    await this.notifications.notify(this.db, {
      userIds: owners.map((owner) => owner.userId).filter((id) => id !== space.userId),
      spaceId: space.spaceId,
      kind: "space.left",
      actorName: leaver?.displayName ?? null,
      data: { role: space.role, spaceKind: space.kind },
    });
    return { id: space.memberId, left: true };
  }

  private async activeMember(tx: DbExecutor, space: SpaceContext, memberId: string) {
    const [target] = await tx
      .select({ id: spaceMembers.id, role: spaceMembers.role, userId: spaceMembers.userId })
      .from(spaceMembers)
      .where(and(eq(spaceMembers.id, memberId), eq(spaceMembers.spaceId, space.spaceId), eq(spaceMembers.status, "active")))
      .limit(1);
    if (!target) throw new ApiError("NOT_FOUND", "That person was not found here.", 404);
    return target;
  }

  /**
   * A space always keeps at least one owner. The owners' rows are locked first, so two owners removing or demoting
   * each other at the same moment can't both succeed and leave the space with none.
   */
  private async assertAnotherOwner(tx: DbExecutor, space: SpaceContext, leavingId: string) {
    const owners = await tx
      .select({ id: spaceMembers.id })
      .from(spaceMembers)
      .where(and(eq(spaceMembers.spaceId, space.spaceId), eq(spaceMembers.role, "owner"), eq(spaceMembers.status, "active")))
      .for("update");
    if (!owners.some((owner) => owner.id !== leavingId)) throw new ApiError("LAST_OWNER", "Make someone else an owner first.", 409);
  }

  /** Finds a live invite by its token hash: the only way into a space without already being in it. */
  private async openInvite(raw: unknown) {
    const { token } = spaceInviteTokenSchema.parse(raw ?? {});
    const [invite] = await this.db.select().from(spaceInvites).where(eq(spaceInvites.tokenHash, sha256Hex(token))).limit(1);
    if (!invite) throw new ApiError("NOT_FOUND", "This invite link was not found. Ask for a new one.", 404);
    if (invite.revokedAt) throw inviteGone("LINK_REVOKED", "This invite link was cancelled. Ask for a new one.");
    if (invite.acceptedAt) throw inviteGone("LINK_ANSWERED", "This invite link was already used.");
    if (invite.expiresAt.getTime() <= Date.now()) throw inviteGone("LINK_EXPIRED", "This invite link has expired. Ask for a new one.");
    // A deleted book or group can't be joined, and its name is no longer shown.
    const [space] = await this.db.select({ status: spaces.status, kind: spaces.kind }).from(spaces).where(eq(spaces.id, invite.spaceId)).limit(1);
    if (!space || space.status === "closed") throw inviteGone("LINK_REVOKED", "This book or group no longer exists.");
    return { ...invite, spaceKind: space.kind };
  }

  /** Writes an audit event for a space (ADR-107), as the tables' owner: audit is not a space table. No user: done by link. */
  async record(actor: Omit<Actor, "userId"> & { userId: string | null }, spaceId: string, action: string, entityType: string, entityId: string, metadata?: Record<string, unknown>) {
    await this.db.insert(auditEvents).values({
      id: newId(),
      tenantId: null,
      spaceId,
      actorUserId: actor.userId,
      action,
      entityType,
      entityId,
      correlationId: actor.correlationId,
      metadataJson: metadata ? JSON.stringify(metadata) : null,
      ip: actor.ip ?? null,
      userAgent: actor.userAgent ?? null,
    });
  }
}
