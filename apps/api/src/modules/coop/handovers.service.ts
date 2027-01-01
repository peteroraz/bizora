import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  coopHandoverConfirmSchema,
  coopHandoverCreateSchema,
  coopHandoverRejectSchema,
  coopHandoverReverseSchema,
  GROUP_ROLES,
  type GroupRules,
  handoverFromFor,
  spacePermissionsFor,
} from "@bizora/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { coopGroups, coopHandovers, coopRuleVersions, evidenceFiles, evidenceLinks } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { plainText } from "../evidence/clean-receipt.js";
import { rowsOf } from "../pricing/rows.js";
import { AccountNotificationsService } from "../spaces/account-notifications.service.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { SpacesService } from "../spaces/spaces.service.js";
import { CoopLedgerService, type Place } from "./ledger.service.js";
import { CoopMembersService } from "./members.service.js";

type Row = typeof coopHandovers.$inferSelect;

/** The group roles that confirm money (coop.verify): the owner, the chairman and the treasurer. */
const CHECKERS = GROUP_ROLES.filter((role) => spacePermissionsFor("group", role).includes("coop.verify"));

/**
 * Hand-overs (ADR-141, CO6).
 *
 * - A collector records cash they hand to the treasurer or pay into the group's bank account; the treasurer (or the
 *   owner, who holds cash as the treasurer does) records their cash paid into the bank. The id is made on the phone,
 *   so a hand-over kept with no network is saved once.
 * - Nobody hands over more than the records say they hold: what was verified, plus what is still to be checked.
 * - Someone else with verify permission confirms it, against the cash counted or the bank app, or rejects it with a
 *   reason. Nobody confirms their own: the database refuses it too. Only a confirmed hand-over moves money in the
 *   group's ledger, once, and only once the money it comes from was checked: no place ever holds less than nothing.
 * - A confirmed hand-over is undone only by a reversal with a reason, as for contributions (ADR-136).
 * - Who holds what: each collector, the treasurer and the bank, worked out from the ledger and from what is waiting.
 */
@Injectable()
export class CoopHandoversService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(CoopMembersService) private readonly members: CoopMembersService,
    @Inject(CoopLedgerService) private readonly ledger: CoopLedgerService,
    @Inject(AccountNotificationsService) private readonly notifications: AccountNotificationsService,
  ) {}

  async record(space: SpaceContext, raw: unknown) {
    this.assertGroup(space);
    const input = coopHandoverCreateSchema.parse(raw ?? {});
    const mine = handoverFromFor(space.role);
    if (!mine) throw new ApiError("SPACE_FORBIDDEN", "Only a collector or the treasurer hands money over.", 403);
    if (input.from !== mine) invalid("from", mine === "collector" ? "You hand over your own cash, as the collector." : "You hand over the treasurer's cash.");
    const reference = input.reference ? plainText(input.reference, 80) || null : null;
    const note = input.note ? plainText(input.note, 200) || null : null;
    if (input.handedOn > dayIn(space.timeZone)) invalid("handedOn", "That day hasn't come yet.");
    if (input.handedOn < "2000-01-01") invalid("handedOn", "Check the date: it is before the year 2000.");
    const hash = createHash("sha256")
      .update(JSON.stringify([input.from, input.to, input.amountMinor, input.handedOn, reference, note, input.evidenceId ?? null]))
      .digest("hex");

    // A record sent again (an offline retry) is answered with the first one, before any other check.
    const earlier = await this.spaceDb.run(space.spaceId, (tx) => this.sameRequest(tx, space, input.id, hash));
    if (earlier) return { handover: await this.view(space, earlier), replayed: true };
    await this.members.assertOfficersReady(space.spaceId);
    const from: Place = input.from === "collector" ? { kind: "collector", officerId: space.memberId } : { kind: "treasurer" };
    const saved = await this.spaceDb
      .run(space.spaceId, async (tx) => {
        // Held while checking, so two hand-overs at once can't both take the same money.
        await tx.select({ id: coopGroups.spaceId }).from(coopGroups).where(eq(coopGroups.spaceId, space.spaceId)).for("update").limit(1);
        const holding = await this.holdingAt(tx, space.spaceId, from);
        if (BigInt(input.amountMinor) > holding) {
          invalid("amountMinor", holding > 0n ? "That is more than the records say you are holding. Check the amount, or record the contributions you collected first." : "The records say you aren't holding any of the group's money. Record the contributions you collected first.");
        }
        if (input.evidenceId) {
          const [file] = await tx.select({ id: evidenceFiles.id }).from(evidenceFiles).where(and(eq(evidenceFiles.id, input.evidenceId), eq(evidenceFiles.spaceId, space.spaceId))).limit(1);
          if (!file) invalid("evidenceId", "That receipt isn't in this group.");
        }
        const [row] = await tx
          .insert(coopHandovers)
          .values({
            id: input.id,
            spaceId: space.spaceId,
            fromPlace: input.from,
            fromOfficerId: input.from === "collector" ? space.memberId : null,
            toPlace: input.to,
            amountMinor: BigInt(input.amountMinor),
            handedOn: input.handedOn,
            reference,
            note,
            requestHash: hash,
            reportedByUserId: space.userId,
          })
          .returning();
        if (input.evidenceId) await tx.insert(evidenceLinks).values({ evidenceId: input.evidenceId, spaceId: space.spaceId, entityType: "coop_handover", entityId: input.id });
        return row!;
      })
      .catch(async (error: unknown) => {
        if (!isUniqueClash(error)) throw error;
        const again = await this.spaceDb.run(space.spaceId, (tx) => this.sameRequest(tx, space, input.id, hash));
        if (again) return again;
        throw new ApiError("CONFLICT", "That record's id was already used for a different record.", 409);
      });
    await this.spaces.record(space, space.spaceId, "coop.handover.report", "coop_handover", saved.id, { from: saved.fromPlace, to: saved.toPlace, amountMinor: saved.amountMinor.toString() });
    // Those who can confirm it are told, never with the amount (ADR-016).
    const checkers = rowsOf<{ user_id: string }>(
      await this.db.execute(sql`SELECT user_id FROM space_members WHERE space_id = ${space.spaceId}::uuid AND status = 'active' AND role IN (${sql.join(CHECKERS.map((role) => sql`${role}`), sql`, `)}) AND user_id <> ${space.userId}::uuid`),
    ).map((row) => row.user_id);
    await this.notifications.notify(this.db, { userIds: checkers, spaceId: space.spaceId, kind: "handover.reported", actorName: await this.nameOf(space.userId), data: { spaceKind: "group", handoverId: saved.id } });
    return { handover: await this.view(space, saved), replayed: false };
  }

  /**
   * Hand-overs, newest first, with who holds the group's money. A collector sees their own hand-overs and what they
   * hold; the other officers see everyone's.
   */
  async list(space: SpaceContext, query: { status?: string; mine?: string }) {
    this.assertGroup(space);
    const status = ["reported", "confirmed", "rejected", "reversed"].includes(query.status ?? "") ? query.status : null;
    const onlyMine = space.role === "collector";
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const own = onlyMine || query.mine === "1" ? sql`AND (h.reported_by_user_id = ${space.userId}::uuid OR h.from_officer_id = ${space.memberId}::uuid)` : sql``;
      const rows = rowsOf<HandoverRow>(
        await tx.execute(sql`
          SELECT ${HANDOVER_COLUMNS} ${HANDOVER_JOINS}
          WHERE h.space_id = ${space.spaceId}::uuid ${status ? sql`AND h.status = ${status}` : sql``} ${own}
          ORDER BY h.reported_at DESC LIMIT 200`),
      );
      const [counts] = rowsOf<{ reported: number; confirmed: number; rejected: number; reversed: number; reported_minor: string }>(
        await tx.execute(sql`
          SELECT count(*) FILTER (WHERE status = 'reported')::int AS reported, count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
            count(*) FILTER (WHERE status = 'rejected')::int AS rejected, count(*) FILTER (WHERE status = 'reversed')::int AS reversed,
            coalesce(sum(amount_minor) FILTER (WHERE status = 'reported'), 0)::text AS reported_minor
          FROM coop_handovers h WHERE h.space_id = ${space.spaceId}::uuid ${onlyMine ? own : sql``}`),
      );
      const holdings = await this.holdings(tx, space.spaceId);
      const mineNow = handoverFromFor(space.role);
      return {
        items: rows.map((row) => viewOf(row, space.userId)),
        counts: { reported: counts!.reported, confirmed: counts!.confirmed, rejected: counts!.rejected, reversed: counts!.reversed, reportedMinor: counts!.reported_minor },
        holdings: onlyMine ? { ...holdings, collectors: holdings.collectors.filter((item) => item.officerId === space.memberId), treasurer: null, bank: null } : holdings,
        /** What this person can hand over now, by the records, if they hand money over at all. */
        mine: mineNow ? { from: mineNow, holdingMinor: (await this.holdingAt(tx, space.spaceId, mineNow === "collector" ? { kind: "collector", officerId: space.memberId } : { kind: "treasurer" })).toString() } : null,
      };
    });
  }

  /** Confirms a hand-over: the money moves in the group's ledger, once. */
  async confirm(space: SpaceContext, handoverId: string, raw: unknown) {
    this.assertGroup(space);
    coopHandoverConfirmSchema.parse(raw ?? {});
    const done = await this.spaceDb.run(space.spaceId, async (tx) => {
      const row = await this.lock(tx, space, handoverId);
      if (row.status === "confirmed" && row.confirmedByUserId === space.userId) return { row, replayed: true };
      if (row.status !== "reported") throw new ApiError("CONFLICT", `This hand-over was already ${row.status}.`, 409);
      this.assertNotOwn(space, row);
      // Only checked money moves: contributions still to check come first, so no place ever holds less than nothing.
      const balances = await this.ledger.balances(tx, space.spaceId);
      const checked = row.fromPlace === "treasurer" ? balances.places.treasurer : (balances.places.collectors.find((item) => item.officerId === row.fromOfficerId)?.heldMinor ?? 0n);
      if (checked < row.amountMinor) {
        throw new ApiError("NOT_CHECKED_YET", "The checked money doesn't cover this hand-over yet. Verify the contributions (and confirm the hand-overs) it comes from first, then confirm it.", 409);
      }
      await this.ledger.confirmedHandover(tx, { spaceId: space.spaceId, handoverId: row.id, from: fromOf(row), to: { kind: row.toPlace }, amountMinor: row.amountMinor, on: dayIn(space.timeZone), userId: space.userId });
      const [updated] = await tx.update(coopHandovers).set({ status: "confirmed", confirmedByUserId: space.userId, confirmedAt: new Date() }).where(eq(coopHandovers.id, row.id)).returning();
      return { row: updated!, replayed: false };
    });
    if (!done.replayed) await this.spaces.record(space, space.spaceId, "coop.handover.confirm", "coop_handover", handoverId, { amountMinor: done.row.amountMinor.toString() });
    return { handover: await this.view(space, done.row), replayed: done.replayed };
  }

  /** Rejects a hand-over, with a reason. Nothing moves; whoever recorded it is told. */
  async reject(space: SpaceContext, handoverId: string, raw: unknown) {
    this.assertGroup(space);
    const input = coopHandoverRejectSchema.parse(raw ?? {});
    const reason = plainText(input.reason, 200);
    const row = await this.spaceDb.run(space.spaceId, async (tx) => {
      const current = await this.lock(tx, space, handoverId);
      if (current.status !== "reported") throw new ApiError("CONFLICT", `This hand-over was already ${current.status}.`, 409);
      this.assertNotOwn(space, current);
      const [updated] = await tx.update(coopHandovers).set({ status: "rejected", rejectedByUserId: space.userId, rejectedAt: new Date(), rejectReason: reason }).where(eq(coopHandovers.id, current.id)).returning();
      return updated!;
    });
    await this.spaces.record(space, space.spaceId, "coop.handover.reject", "coop_handover", handoverId, { reason });
    await this.notifications.notify(this.db, { userIds: [row.reportedByUserId], spaceId: space.spaceId, kind: "handover.rejected", actorName: await this.nameOf(space.userId), data: { spaceKind: "group", handoverId: row.id, summary: reason } });
    return { handover: await this.view(space, row) };
  }

  /** Undoes a confirmed hand-over, as for contributions: at once, or with someone else agreeing when the rules ask for two. */
  async reverse(space: SpaceContext, handoverId: string, raw: unknown) {
    this.assertGroup(space);
    const input = coopHandoverReverseSchema.parse(raw ?? {});
    const reason = input.reason ? plainText(input.reason, 200) : null;
    const result = await this.spaceDb.run(space.spaceId, async (tx) => {
      const row = await this.lock(tx, space, handoverId);
      if (row.status === "reversed") return { row, state: "reversed" as const, replayed: true };
      if (row.status !== "confirmed") throw new ApiError("CONFLICT", "Only a confirmed hand-over can be undone.", 409);
      const approvers = await this.correctionApprovers(tx, space);
      if (approvers === 2 && !row.reversalRequestedByUserId) {
        if (!reason) invalid("reason", "Say why it should be undone.");
        const [asked] = await tx.update(coopHandovers).set({ reversalRequestedByUserId: space.userId, reversalRequestedAt: new Date(), reversalReason: reason }).where(eq(coopHandovers.id, row.id)).returning();
        return { row: asked!, state: "requested" as const, replayed: false };
      }
      if (approvers === 2 && row.reversalRequestedByUserId === space.userId) throw new ApiError("SPACE_FORBIDDEN", "The rules need someone else to agree to undo this.", 403);
      if (!row.reversalRequestedByUserId && !reason) invalid("reason", "Say why it should be undone.");
      // The money can only go back if it is still where it went: not already handed on (the treasurer to the bank).
      const balances = await this.ledger.balances(tx, space.spaceId);
      if ((row.toPlace === "treasurer" ? balances.places.treasurer : balances.places.bank) < row.amountMinor) {
        throw new ApiError("CONFLICT", "This money was already handed on from there. Undo that hand-over first.", 409);
      }
      await this.ledger.reverse(tx, { spaceId: space.spaceId, sourceType: "handover", sourceId: row.id, on: dayIn(space.timeZone), userId: space.userId, memo: row.reversalReason ?? reason ?? undefined });
      const [undone] = await tx
        .update(coopHandovers)
        .set({
          status: "reversed",
          reversedByUserId: space.userId,
          reversedAt: new Date(),
          ...(row.reversalRequestedByUserId ? {} : { reversalRequestedByUserId: space.userId, reversalRequestedAt: new Date(), reversalReason: reason }),
        })
        .where(eq(coopHandovers.id, row.id))
        .returning();
      return { row: undone!, state: "reversed" as const, replayed: false };
    });
    if (!result.replayed) await this.spaces.record(space, space.spaceId, result.state === "requested" ? "coop.handover.reverse_requested" : "coop.handover.reverse", "coop_handover", handoverId, { reason: result.row.reversalReason });
    return { handover: await this.view(space, result.row), state: result.state };
  }

  /**
   * Who holds the group's money. For each collector, the treasurer and the bank:
   * - `ledgerMinor`: verified contributions and confirmed hand-overs, from the ledger;
   * - `toCheckMinor`: contributions recorded as held there, not yet checked;
   * - `comingMinor` and `goingMinor`: hand-overs into and out of it, not yet confirmed;
   * - `holdingMinor`: what it should hold by the records, all of these together.
   */
  async holdings(tx: DbExecutor, spaceId: string) {
    const balances = await this.ledger.balances(tx, spaceId);
    const waiting = rowsOf<{ place: string; officer_id: string | null; to_check: string; coming: string; going: string }>(
      await tx.execute(sql`
        SELECT place, officer_id, sum(to_check)::text AS to_check, sum(coming)::text AS coming, sum(going)::text AS going FROM (
          SELECT held_by AS place, holder_officer_id AS officer_id, amount_minor AS to_check, 0 AS coming, 0 AS going FROM coop_collections WHERE space_id = ${spaceId}::uuid AND status = 'reported'
          UNION ALL SELECT to_place, NULL, 0, amount_minor, 0 FROM coop_handovers WHERE space_id = ${spaceId}::uuid AND status = 'reported'
          UNION ALL SELECT from_place, from_officer_id, 0, 0, amount_minor FROM coop_handovers WHERE space_id = ${spaceId}::uuid AND status = 'reported'
        ) w GROUP BY place, officer_id`),
    );
    const pending = (place: string, officerId: string | null = null) => {
      const found = waiting.find((row) => row.place === place && row.officer_id === officerId);
      return { toCheck: BigInt(found?.to_check ?? "0"), coming: BigInt(found?.coming ?? "0"), going: BigInt(found?.going ?? "0") };
    };
    const line = (ledger: bigint, waitingNow: { toCheck: bigint; coming: bigint; going: bigint }) => ({
      ledgerMinor: ledger.toString(),
      toCheckMinor: waitingNow.toCheck.toString(),
      comingMinor: waitingNow.coming.toString(),
      goingMinor: waitingNow.going.toString(),
      holdingMinor: (ledger + waitingNow.toCheck + waitingNow.coming - waitingNow.going).toString(),
    });
    // Every collector now, and anyone who was one and still holds or owes something by the records.
    const officers = rowsOf<{ id: string; name: string | null; role: string; status: string }>(
      await tx.execute(sql`
        SELECT sm.id, u.display_name AS name, sm.role, sm.status FROM space_members sm JOIN users u ON u.id = sm.user_id
        WHERE sm.space_id = ${spaceId}::uuid AND ((sm.role = 'collector' AND sm.status = 'active')
          OR sm.id IN (SELECT officer_id FROM coop_accounts WHERE space_id = ${spaceId}::uuid AND officer_id IS NOT NULL)
          OR sm.id IN (SELECT holder_officer_id FROM coop_collections WHERE space_id = ${spaceId}::uuid AND holder_officer_id IS NOT NULL))
        ORDER BY u.display_name`),
    );
    const collectors = officers
      .map((officer) => ({
        officerId: officer.id,
        name: officer.name,
        stillCollector: officer.role === "collector" && officer.status === "active",
        ...line(balances.places.collectors.find((item) => item.officerId === officer.id)?.heldMinor ?? 0n, pending("collector", officer.id)),
      }))
      .filter((item) => item.stillCollector || item.holdingMinor !== "0" || item.ledgerMinor !== "0");
    return { collectors, treasurer: line(balances.places.treasurer, pending("treasurer")), bank: line(balances.places.bank, pending("bank")) };
  }

  /** What a place holds by the records: confirmed and verified money, with what is waiting in and out. */
  private async holdingAt(tx: DbExecutor, spaceId: string, place: Place) {
    const all = await this.holdings(tx, spaceId);
    if (place.kind === "collector") return BigInt(all.collectors.find((item) => item.officerId === place.officerId)?.holdingMinor ?? "0");
    return BigInt(place.kind === "treasurer" ? all.treasurer.holdingMinor : all.bank.holdingMinor);
  }

  private async view(space: SpaceContext, row: Row) {
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const [found] = rowsOf<HandoverRow>(await tx.execute(sql`SELECT ${HANDOVER_COLUMNS} ${HANDOVER_JOINS} WHERE h.id = ${row.id}::uuid`));
      return viewOf(found!, space.userId);
    });
  }

  private async sameRequest(tx: DbExecutor, space: SpaceContext, id: string, hash: string) {
    const [row] = await tx.select().from(coopHandovers).where(eq(coopHandovers.id, id)).limit(1);
    if (!row) return null;
    if (row.spaceId !== space.spaceId || row.requestHash !== hash || row.reportedByUserId !== space.userId) throw new ApiError("CONFLICT", "That record's id was already used for a different record.", 409);
    return row;
  }

  private async lock(tx: DbExecutor, space: SpaceContext, handoverId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(handoverId)) throw notFound();
    const [row] = await tx.select().from(coopHandovers).where(and(eq(coopHandovers.id, handoverId), eq(coopHandovers.spaceId, space.spaceId))).for("update").limit(1);
    if (!row) throw notFound();
    return row;
  }

  private assertNotOwn(space: SpaceContext, row: Row) {
    if (row.reportedByUserId === space.userId) throw new ApiError("SPACE_FORBIDDEN", "You recorded this one. Someone else confirms it.", 403);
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

type HandoverRow = {
  id: string;
  from_place: "collector" | "treasurer";
  from_officer_id: string | null;
  from_name: string | null;
  to_place: "treasurer" | "bank";
  amount_minor: string;
  handed_on: string | Date;
  reference: string | null;
  note: string | null;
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

const HANDOVER_COLUMNS = sql`h.id, h.from_place, h.from_officer_id, fu.display_name AS from_name, h.to_place, h.amount_minor::text AS amount_minor, h.handed_on, h.reference, h.note,
  h.reported_by_user_id, ru.display_name AS reported_by, h.reported_at, h.status, cu.display_name AS checked_by, coalesce(h.confirmed_at, h.rejected_at) AS checked_at, h.reject_reason,
  h.reversal_requested_by_user_id, xu.display_name AS reversal_requested_by, h.reversal_reason,
  (SELECT l.evidence_id FROM evidence_links l WHERE l.entity_type = 'coop_handover' AND l.entity_id = h.id LIMIT 1) AS evidence_id`;
const HANDOVER_JOINS = sql`FROM coop_handovers h
  LEFT JOIN space_members fm ON fm.id = h.from_officer_id LEFT JOIN users fu ON fu.id = fm.user_id
  LEFT JOIN users ru ON ru.id = h.reported_by_user_id LEFT JOIN users cu ON cu.id = coalesce(h.confirmed_by_user_id, h.rejected_by_user_id)
  LEFT JOIN users xu ON xu.id = h.reversal_requested_by_user_id`;

const text = (value: string | Date | null) => (value === null ? null : typeof value === "string" ? value : value.toISOString());

function viewOf(row: HandoverRow, userId: string) {
  return {
    id: row.id,
    from: row.from_place,
    collector: row.from_officer_id ? { officerId: row.from_officer_id, name: row.from_name } : null,
    to: row.to_place,
    amountMinor: row.amount_minor,
    handedOn: text(row.handed_on)!.slice(0, 10),
    reference: row.reference,
    note: row.note,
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

function fromOf(row: Row): Place {
  return row.fromPlace === "collector" ? { kind: "collector", officerId: row.fromOfficerId! } : { kind: "treasurer" };
}

function invalid(field: string, message: string): never {
  throw new ApiError("VALIDATION_FAILED", message, 400, [{ field, message }]);
}

const notFound = () => new ApiError("NOT_FOUND", "That hand-over was not found in this group.", 404);

function isUniqueClash(error: unknown) {
  const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
  return code === "23505";
}
