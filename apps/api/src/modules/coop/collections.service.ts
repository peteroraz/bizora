import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  coopCollectionCreateSchema,
  coopCollectionRejectSchema,
  coopCollectionReverseSchema,
  coopCollectionVerifySchema,
  defaultHolder,
  type GroupRules,
} from "@bizora/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { coopAllocations, coopCollections, coopGroups, coopMembers, coopRuleVersions, evidenceFiles, evidenceLinks } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { rowsOf } from "../pricing/rows.js";
import { plainText } from "../evidence/clean-receipt.js";
import { AccountNotificationsService } from "../spaces/account-notifications.service.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { SpacesService } from "../spaces/spaces.service.js";
import { allocateCollection } from "./allocations.js";
import { CoopLedgerService, type Place } from "./ledger.service.js";
import { CoopMembersService } from "./members.service.js";
import { CoopRoundsService } from "./rounds.service.js";

type Row = typeof coopCollections.$inferSelect;

/**
 * Recording contributions and checking them (ADR-136, CO5).
 *
 * - A collector, the treasurer or the owner reports money a member paid: amount, cash, transfer or POS, the day, a
 *   reference, and where the money is now. The id is made on the phone; sending it again (an offline retry) saves it
 *   once. A group records money only once it has a treasurer or chairman besides the owner (16 Dec).
 * - Someone else with verify permission checks it and verifies or rejects it. Nobody checks their own: the database
 *   refuses it too.
 * - Only verified money counts. Verifying pays the member's rounds (chosen rounds first, then the oldest unpaid), then
 *   any penalty, then ahead; money recorded for the penalty pays that first (ADR-137). It posts to the group's ledger
 *   once. Rejecting posts nothing.
 * - A verified collection is undone only by a reversal with a reason: the ledger entry and the allocations are
 *   mirrored, and the original stays. With two approvers for corrections in the rules, someone else completes it.
 */
@Injectable()
export class CoopCollectionsService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(CoopMembersService) private readonly members: CoopMembersService,
    @Inject(CoopRoundsService) private readonly rounds: CoopRoundsService,
    @Inject(CoopLedgerService) private readonly ledger: CoopLedgerService,
    @Inject(AccountNotificationsService) private readonly notifications: AccountNotificationsService,
  ) {}

  async record(space: SpaceContext, raw: unknown) {
    this.assertGroup(space);
    const input = coopCollectionCreateSchema.parse(raw ?? {});
    const reference = input.reference ? plainText(input.reference, 80) || null : null;
    const note = input.note ? plainText(input.note, 200) || null : null;
    const heldBy = input.heldBy ?? defaultHolder(input.method, space.role === "collector");
    if (heldBy === "collector" && space.role !== "collector") invalid("heldBy", "Only a collector holds money as the collector. Choose the treasurer or the bank.");
    if (input.receivedOn > dayIn(space.timeZone)) invalid("receivedOn", "That day hasn't come yet.");
    if (input.receivedOn < "2000-01-01") invalid("receivedOn", "Check the date: it is before the year 2000.");
    const pays = input.pays ?? "rounds";
    // What it pays joins the hash only when it isn't the usual, so records kept on phones before ADR-137 still match.
    const hashed: unknown[] = [input.memberId, input.amountMinor, input.method, input.receivedOn, reference, note, heldBy, input.evidenceId ?? null];
    if (pays !== "rounds") hashed.push(pays);
    const hash = createHash("sha256").update(JSON.stringify(hashed)).digest("hex");

    // A record sent again (an offline retry) is answered with the first one, before any other check.
    const earlier = await this.spaceDb.run(space.spaceId, (tx) => this.sameRequest(tx, space, input.id, hash));
    if (earlier) return { collection: await this.view(space, earlier), replayed: true };
    await this.members.assertOfficersReady(space.spaceId);
    const saved = await this.spaceDb
      .run(space.spaceId, async (tx) => {
        const [member] = await tx.select({ id: coopMembers.id }).from(coopMembers).where(and(eq(coopMembers.id, input.memberId), eq(coopMembers.spaceId, space.spaceId))).limit(1);
        if (!member) invalid("memberId", "That member isn't in this group.");
        if (input.evidenceId) {
          const [file] = await tx.select({ id: evidenceFiles.id }).from(evidenceFiles).where(and(eq(evidenceFiles.id, input.evidenceId), eq(evidenceFiles.spaceId, space.spaceId))).limit(1);
          if (!file) invalid("evidenceId", "That receipt isn't in this group.");
        }
        const [row] = await tx
          .insert(coopCollections)
          .values({
            id: input.id,
            spaceId: space.spaceId,
            memberId: input.memberId,
            amountMinor: BigInt(input.amountMinor),
            method: input.method,
            receivedOn: input.receivedOn,
            reference,
            note,
            heldBy,
            holderOfficerId: heldBy === "collector" ? space.memberId : null,
            pays,
            requestHash: hash,
            reportedByUserId: space.userId,
          })
          .returning();
        if (input.evidenceId) await tx.insert(evidenceLinks).values({ evidenceId: input.evidenceId, spaceId: space.spaceId, entityType: "coop_collection", entityId: input.id });
        return row!;
      })
      .catch(async (error: unknown) => {
        if (!isUniqueClash(error)) throw error;
        // Sent twice at the same moment: the other one saved it.
        const again = await this.spaceDb.run(space.spaceId, (tx) => this.sameRequest(tx, space, input.id, hash));
        if (again) return again;
        throw new ApiError("CONFLICT", "That record's id was already used for a different record.", 409);
      });
    await this.spaces.record(space, space.spaceId, "coop.collection.report", "coop_collection", saved.id, { memberId: saved.memberId, amountMinor: saved.amountMinor.toString(), method: saved.method, heldBy: saved.heldBy, pays: saved.pays });
    return { collection: await this.view(space, saved), replayed: false };
  }

  /** Collections, newest first: to check, verified, rejected or undone; one member's; or only the ones I recorded. */
  async list(space: SpaceContext, query: { status?: string; memberId?: string; mine?: string }) {
    this.assertGroup(space);
    const status = ["reported", "verified", "rejected", "reversed"].includes(query.status ?? "") ? query.status : null;
    const member = query.memberId && /^[0-9a-f-]{36}$/i.test(query.memberId) ? query.memberId : null;
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const rows = rowsOf<CollectionRow>(
        await tx.execute(sql`
          SELECT ${COLLECTION_COLUMNS}
          FROM coop_collections c JOIN coop_members m ON m.id = c.member_id
          LEFT JOIN users ru ON ru.id = c.reported_by_user_id LEFT JOIN users vu ON vu.id = coalesce(c.verified_by_user_id, c.rejected_by_user_id)
          LEFT JOIN users xu ON xu.id = c.reversal_requested_by_user_id
          WHERE c.space_id = ${space.spaceId}::uuid
            ${status ? sql`AND c.status = ${status}` : sql``}
            ${member ? sql`AND c.member_id = ${member}::uuid` : sql``}
            ${query.mine === "1" ? sql`AND c.reported_by_user_id = ${space.userId}::uuid` : sql``}
          ORDER BY c.reported_at DESC LIMIT 200`),
      );
      const [counts] = rowsOf<{ reported: number; verified: number; rejected: number; reversed: number; reported_minor: string }>(
        await tx.execute(sql`
          SELECT count(*) FILTER (WHERE status = 'reported')::int AS reported, count(*) FILTER (WHERE status = 'verified')::int AS verified,
            count(*) FILTER (WHERE status = 'rejected')::int AS rejected, count(*) FILTER (WHERE status = 'reversed')::int AS reversed,
            coalesce(sum(amount_minor) FILTER (WHERE status = 'reported'), 0)::text AS reported_minor
          FROM coop_collections WHERE space_id = ${space.spaceId}::uuid`),
      );
      return {
        items: rows.map((row) => viewOf(row, space.userId)),
        counts: { reported: counts!.reported, verified: counts!.verified, rejected: counts!.rejected, reversed: counts!.reversed, reportedMinor: counts!.reported_minor },
      };
    });
  }

  /** Verifies a reported collection: pays the member's rounds and posts it to the group's ledger, once. */
  async verify(space: SpaceContext, collectionId: string, raw: unknown) {
    this.assertGroup(space);
    const input = coopCollectionVerifySchema.parse(raw ?? {});
    // The rounds due by now are made first, so the money pays them rather than going ahead.
    await this.rounds.catchUp(space.spaceId, space.timeZone);
    const done = await this.spaceDb.run(space.spaceId, async (tx) => {
      const row = await this.lock(tx, space, collectionId);
      if (row.status === "verified" && row.verifiedByUserId === space.userId) return { row, replayed: true };
      if (row.status !== "reported") throw new ApiError("CONFLICT", `This collection was already ${row.status}.`, 409);
      this.assertNotOwn(space, row);
      const [group] = await tx.select({ kind: coopGroups.kind }).from(coopGroups).where(eq(coopGroups.spaceId, space.spaceId)).limit(1);
      const { penaltyMinor } = await allocateCollection(tx, { spaceId: space.spaceId, collectionId: row.id, memberId: row.memberId, amountMinor: row.amountMinor, rounds: input.rounds, pays: row.pays });
      await this.ledger.verifiedCollection(tx, {
        spaceId: space.spaceId,
        collectionId: row.id,
        memberId: row.memberId,
        groupKind: group!.kind,
        holder: placeOf(row),
        amountMinor: row.amountMinor,
        penaltyMinor,
        on: dayIn(space.timeZone),
        userId: space.userId,
      });
      const [updated] = await tx.update(coopCollections).set({ status: "verified", verifiedByUserId: space.userId, verifiedAt: new Date() }).where(eq(coopCollections.id, row.id)).returning();
      return { row: updated!, replayed: false };
    });
    if (!done.replayed) await this.spaces.record(space, space.spaceId, "coop.collection.verify", "coop_collection", collectionId, { amountMinor: done.row.amountMinor.toString(), rounds: input.rounds ?? [] });
    return { collection: await this.view(space, done.row), replayed: done.replayed };
  }

  /** Rejects a reported collection, with a reason. Nothing is posted; the person who recorded it is told. */
  async reject(space: SpaceContext, collectionId: string, raw: unknown) {
    this.assertGroup(space);
    const input = coopCollectionRejectSchema.parse(raw ?? {});
    const reason = plainText(input.reason, 200);
    const row = await this.spaceDb.run(space.spaceId, async (tx) => {
      const current = await this.lock(tx, space, collectionId);
      if (current.status !== "reported") throw new ApiError("CONFLICT", `This collection was already ${current.status}.`, 409);
      this.assertNotOwn(space, current);
      const [updated] = await tx.update(coopCollections).set({ status: "rejected", rejectedByUserId: space.userId, rejectedAt: new Date(), rejectReason: reason }).where(eq(coopCollections.id, current.id)).returning();
      return updated!;
    });
    await this.spaces.record(space, space.spaceId, "coop.collection.reject", "coop_collection", collectionId, { reason });
    const [member] = await this.spaceDb.run(space.spaceId, (tx) => tx.select({ name: coopMembers.name }).from(coopMembers).where(eq(coopMembers.id, row.memberId)).limit(1));
    await this.notifications.notify(this.db, {
      userIds: [row.reportedByUserId],
      spaceId: space.spaceId,
      kind: "collection.rejected",
      actorName: await this.nameOf(space.userId),
      data: { spaceKind: "group", collectionId: row.id, summary: `${member?.name ?? ""}: ${reason}` },
    });
    return { collection: await this.view(space, row) };
  }

  /**
   * Undoes a verified collection. With one approver for corrections, at once; with two, the first call asks and
   * someone else's call completes it. The ledger entry and the allocations are mirrored; the original stays.
   */
  async reverse(space: SpaceContext, collectionId: string, raw: unknown) {
    this.assertGroup(space);
    const input = coopCollectionReverseSchema.parse(raw ?? {});
    const reason = input.reason ? plainText(input.reason, 200) : null;
    const result = await this.spaceDb.run(space.spaceId, async (tx) => {
      const row = await this.lock(tx, space, collectionId);
      if (row.status === "reversed") return { row, state: "reversed" as const, replayed: true };
      if (row.status !== "verified") throw new ApiError("CONFLICT", "Only a verified collection can be undone.", 409);
      const approvers = await this.correctionApprovers(tx, space);
      if (approvers === 2 && !row.reversalRequestedByUserId) {
        if (!reason) invalid("reason", "Say why it should be undone.");
        const [asked] = await tx
          .update(coopCollections)
          .set({ reversalRequestedByUserId: space.userId, reversalRequestedAt: new Date(), reversalReason: reason })
          .where(eq(coopCollections.id, row.id))
          .returning();
        return { row: asked!, state: "requested" as const, replayed: false };
      }
      if (approvers === 2 && row.reversalRequestedByUserId === space.userId) {
        throw new ApiError("SPACE_FORBIDDEN", "The rules need someone else to agree to undo this.", 403);
      }
      if (!row.reversalRequestedByUserId && !reason) invalid("reason", "Say why it should be undone.");
      await this.ledger.reverse(tx, { spaceId: space.spaceId, sourceType: "collection", sourceId: row.id, on: dayIn(space.timeZone), userId: space.userId, memo: row.reversalReason ?? reason ?? undefined });
      const allocations = await tx.select().from(coopAllocations).where(and(eq(coopAllocations.collectionId, row.id), sql`${coopAllocations.reversesAllocationId} IS NULL`));
      const mirrored = new Set(
        (await tx.select({ id: coopAllocations.reversesAllocationId }).from(coopAllocations).where(and(eq(coopAllocations.collectionId, row.id), sql`${coopAllocations.reversesAllocationId} IS NOT NULL`))).map((item) => item.id),
      );
      const mirror = allocations
        .filter((item) => !mirrored.has(item.id))
        .map((item) => ({ id: newId(), spaceId: space.spaceId, collectionId: row.id, obligationId: item.obligationId, kind: item.kind, amountMinor: -item.amountMinor, reversesAllocationId: item.id }));
      if (mirror.length) await tx.insert(coopAllocations).values(mirror);
      const [undone] = await tx
        .update(coopCollections)
        .set({
          status: "reversed",
          reversedByUserId: space.userId,
          reversedAt: new Date(),
          ...(row.reversalRequestedByUserId ? {} : { reversalRequestedByUserId: space.userId, reversalRequestedAt: new Date(), reversalReason: reason }),
        })
        .where(eq(coopCollections.id, row.id))
        .returning();
      return { row: undone!, state: "reversed" as const, replayed: false };
    });
    if (!result.replayed) await this.spaces.record(space, space.spaceId, result.state === "requested" ? "coop.collection.reverse_requested" : "coop.collection.reverse", "coop_collection", collectionId, { reason: result.row.reversalReason });
    return { collection: await this.view(space, result.row), state: result.state };
  }

  private async view(space: SpaceContext, row: Row) {
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const [found] = rowsOf<CollectionRow>(
        await tx.execute(sql`
          SELECT ${COLLECTION_COLUMNS}
          FROM coop_collections c JOIN coop_members m ON m.id = c.member_id
          LEFT JOIN users ru ON ru.id = c.reported_by_user_id LEFT JOIN users vu ON vu.id = coalesce(c.verified_by_user_id, c.rejected_by_user_id)
          LEFT JOIN users xu ON xu.id = c.reversal_requested_by_user_id
          WHERE c.id = ${row.id}::uuid`),
      );
      return viewOf(found!, space.userId);
    });
  }

  private async sameRequest(tx: DbExecutor, space: SpaceContext, id: string, hash: string) {
    const [row] = await tx.select().from(coopCollections).where(eq(coopCollections.id, id)).limit(1);
    if (!row) return null;
    if (row.spaceId !== space.spaceId || row.requestHash !== hash) throw new ApiError("CONFLICT", "That record's id was already used for a different record.", 409);
    return row;
  }

  private async lock(tx: DbExecutor, space: SpaceContext, collectionId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(collectionId)) throw notFound();
    const [row] = await tx.select().from(coopCollections).where(and(eq(coopCollections.id, collectionId), eq(coopCollections.spaceId, space.spaceId))).for("update").limit(1);
    if (!row) throw notFound();
    return row;
  }

  private assertNotOwn(space: SpaceContext, row: Row) {
    if (row.reportedByUserId === space.userId) throw new ApiError("SPACE_FORBIDDEN", "You recorded this one. Someone else checks it.", 403);
  }

  private async correctionApprovers(tx: DbExecutor, space: SpaceContext) {
    const [current] = await tx
      .select({ rules: coopRuleVersions.rules })
      .from(coopRuleVersions)
      .where(and(eq(coopRuleVersions.spaceId, space.spaceId), sql`${coopRuleVersions.effectiveFrom} <= ${dayIn(space.timeZone)}::date`))
      .orderBy(desc(coopRuleVersions.effectiveFrom), desc(coopRuleVersions.version))
      .limit(1);
    return ((current?.rules as GroupRules | undefined)?.approvals?.corrections ?? 1) as 1 | 2;
  }

  private async nameOf(userId: string) {
    const rows = rowsOf<{ display_name: string | null }>(await this.db.execute(sql`SELECT display_name FROM users WHERE id = ${userId}::uuid`));
    return rows[0]?.display_name ?? null;
  }

  private assertGroup(space: SpaceContext) {
    if (space.kind !== "group") throw spaceNotFound();
  }
}

type CollectionRow = {
  id: string;
  member_id: string;
  member_no: number;
  member_name: string;
  amount_minor: string;
  method: string;
  received_on: string | Date;
  reference: string | null;
  note: string | null;
  held_by: string;
  pays: string;
  reported_by_user_id: string;
  reported_by: string | null;
  reported_at: string | Date;
  status: string;
  checked_by: string | null;
  checked_at: string | Date | null;
  reject_reason: string | null;
  reversal_requested_by_user_id: string | null;
  reversal_requested_by: string | null;
  reversal_reason: string | null;
  evidence_id: string | null;
};

const COLLECTION_COLUMNS = sql`c.id, c.member_id, m.member_no, m.name AS member_name, c.amount_minor::text AS amount_minor, c.method, c.received_on, c.reference, c.note, c.held_by, c.pays,
  c.reported_by_user_id, ru.display_name AS reported_by, c.reported_at, c.status, vu.display_name AS checked_by, coalesce(c.verified_at, c.rejected_at) AS checked_at, c.reject_reason,
  c.reversal_requested_by_user_id, xu.display_name AS reversal_requested_by, c.reversal_reason,
  (SELECT l.evidence_id FROM evidence_links l WHERE l.entity_type = 'coop_collection' AND l.entity_id = c.id LIMIT 1) AS evidence_id`;

const text = (value: string | Date | null) => (value === null ? null : typeof value === "string" ? value : value.toISOString());

function viewOf(row: CollectionRow, userId: string) {
  return {
    id: row.id,
    member: { id: row.member_id, memberNo: row.member_no, name: row.member_name },
    amountMinor: row.amount_minor,
    method: row.method,
    receivedOn: text(row.received_on)!.slice(0, 10),
    reference: row.reference,
    note: row.note,
    heldBy: row.held_by,
    pays: row.pays,
    reportedBy: row.reported_by,
    reportedAt: text(row.reported_at),
    mine: row.reported_by_user_id === userId,
    status: row.status,
    checkedBy: row.checked_by,
    checkedAt: text(row.checked_at),
    rejectReason: row.reject_reason,
    reversal: row.reversal_requested_by_user_id ? { requestedBy: row.reversal_requested_by, reason: row.reversal_reason, byMe: row.reversal_requested_by_user_id === userId } : null,
    evidenceId: row.evidence_id,
  };
}

function placeOf(row: Row): Place {
  if (row.heldBy === "collector") return { kind: "collector", officerId: row.holderOfficerId! };
  return { kind: row.heldBy };
}

function invalid(field: string, message: string): never {
  throw new ApiError("VALIDATION_FAILED", message, 400, [{ field, message }]);
}

const notFound = () => new ApiError("NOT_FOUND", "That collection was not found in this group.", 404);

function isUniqueClash(error: unknown) {
  const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
  return code === "23505";
}
