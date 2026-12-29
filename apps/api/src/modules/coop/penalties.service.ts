import { Inject, Injectable } from "@nestjs/common";
import { coopPenaltyAddSchema, coopPenaltyDeclineSchema, coopPenaltyWaiveSchema, type GroupRules } from "@bizora/contracts";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { DbExecutor } from "../../db/database.js";
import { coopGroups, coopObligations, coopRuleVersions, coopWaivers } from "../../db/schema.js";
import { rowsOf } from "../pricing/rows.js";
import { plainText } from "../evidence/clean-receipt.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { SpacesService } from "../spaces/spaces.service.js";
import { chargesFor } from "./allocations.js";
import { penaltiesToAdd } from "./penalty-queries.js";
import { CoopRoundsService } from "./rounds.service.js";

type PenaltyRow = {
  id: string;
  member_id: string;
  member_no: number;
  member_name: string;
  round_id: string;
  number: number;
  due_on: string | Date;
  amount: string;
  charged: string;
  paid: string;
  added_by: string | null;
  added_at: string | Date;
  waiver_id: string | null;
  waiver_status: string | null;
  waiver_reason: string | null;
  waiver_requested_by_user_id: string | null;
  waiver_requested_by: string | null;
  waiver_decided_by: string | null;
};

/**
 * Penalties as charges (ADR-137).
 *
 * - The treasurer, the chairman or the owner adds the rules' penalty for a round a member didn't pay by the end of
 *   the days of grace: one penalty per member per round, at the amount in that round's rules. Never added by itself.
 * - It is its own charge, never hidden in the contribution: money pays the member's rounds first, then penalties,
 *   unless it was recorded for the penalty. Money that paid a penalty is the group's penalty income.
 * - A penalty is waived with a reason. With two approvers for corrections in the rules, someone else agrees; anyone
 *   who checks money can decline the request. The penalty stays on record; a cancelling row takes off what was due.
 */
@Injectable()
export class CoopPenaltiesService {
  constructor(
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(CoopRoundsService) private readonly rounds: CoopRoundsService,
  ) {}

  /** The penalties to add, the ones added (owed, paid or waived, with any waiver asked), and the totals. */
  async list(space: SpaceContext, query: { memberId?: string }) {
    this.assertGroup(space);
    await this.rounds.catchUp(space.spaceId, space.timeZone);
    const memberId = query.memberId && /^[0-9a-f-]{36}$/i.test(query.memberId) ? query.memberId : undefined;
    const today = dayIn(space.timeZone);
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const [current] = await tx
        .select({ rules: coopRuleVersions.rules })
        .from(coopRuleVersions)
        .where(and(eq(coopRuleVersions.spaceId, space.spaceId), sql`${coopRuleVersions.effectiveFrom} <= ${today}::date`))
        .orderBy(desc(coopRuleVersions.effectiveFrom), desc(coopRuleVersions.version))
        .limit(1);
      const penalty = (current?.rules as GroupRules | undefined)?.penalty ?? { amountMinor: "0", graceDays: 0 };
      const toAdd = await penaltiesToAdd(tx, space.spaceId, today, { memberId });
      const rows = rowsOf<PenaltyRow>(
        await tx.execute(sql`
          SELECT d.id, m.id AS member_id, m.member_no, m.name AS member_name, r.id AS round_id, r.number, r.due_on,
            o.amount_minor::text AS amount, d.charged::text AS charged, d.paid::text AS paid, au.display_name AS added_by, o.created_at AS added_at,
            w.id AS waiver_id, w.status AS waiver_status, w.reason AS waiver_reason, w.requested_by_user_id AS waiver_requested_by_user_id,
            wu.display_name AS waiver_requested_by, du.display_name AS waiver_decided_by
          FROM ${chargesFor(space.spaceId, "penalty")} d
          JOIN coop_obligations o ON o.id = d.id
          JOIN coop_rounds r ON r.id = d.round_id JOIN coop_members m ON m.id = d.member_id
          LEFT JOIN users au ON au.id = o.created_by_user_id
          LEFT JOIN coop_waivers w ON w.obligation_id = d.id AND w.status IN ('requested', 'waived')
          LEFT JOIN users wu ON wu.id = w.requested_by_user_id LEFT JOIN users du ON du.id = w.decided_by_user_id
          WHERE true ${memberId ? sql`AND d.member_id = ${memberId}::uuid` : sql``}
          ORDER BY o.created_at DESC, m.member_no LIMIT 300`),
      );
      const items = rows.map((row) => penaltyView(row, space.userId));
      return {
        today,
        rules: { amountMinor: penalty.amountMinor, graceDays: penalty.graceDays },
        toAdd: toAdd.map((row) => ({
          memberId: row.member_id,
          memberNo: row.member_no,
          name: row.name,
          phone: row.phone,
          status: row.status,
          roundId: row.round_id,
          roundNumber: row.number,
          dueOn: dayText(row.due_on),
          graceDays: row.grace,
          unpaidMinor: row.unpaid,
          penaltyMinor: row.penalty,
          // A contribution waiting to be checked may have come in time: check it first.
          waiting: row.waiting,
        })),
        items,
        totals: {
          toAdd: toAdd.filter((row) => !row.waiting).length,
          owedMinor: items.filter((item) => item.status === "owed").reduce((sum, item) => sum + BigInt(item.dueMinor), 0n).toString(),
          owed: items.filter((item) => item.status === "owed").length,
          waiverAsked: items.filter((item) => item.waiver?.status === "requested").length,
        },
      };
    });
  }

  /**
   * Adds penalties, one per member and round, at the amount in that round's rules. Pairs that aren't late, already
   * have one, or have a contribution waiting to be checked are skipped and said why. Sending the same again adds none.
   */
  async add(space: SpaceContext, raw: unknown) {
    this.assertGroup(space);
    const input = coopPenaltyAddSchema.parse(raw ?? {});
    await this.rounds.catchUp(space.spaceId, space.timeZone);
    const today = dayIn(space.timeZone);
    const pairs = [...new Map(input.items.map((item) => [`${item.memberId}:${item.roundId}`, item])).values()];
    const result = await this.spaceDb.run(space.spaceId, async (tx) => {
      // One at a time per group, so two officers adding at once add each penalty once.
      await tx.select({ id: coopGroups.spaceId }).from(coopGroups).where(eq(coopGroups.spaceId, space.spaceId)).for("update").limit(1);
      const late = await penaltiesToAdd(tx, space.spaceId, today, { pairs });
      const lateBy = new Map(late.map((row) => [`${row.member_id}:${row.round_id}`, row]));
      const added: { id: string; memberId: string; roundId: string; amountMinor: string }[] = [];
      const skipped: { memberId: string; roundId: string; why: "not_late" | "waiting" }[] = [];
      for (const pair of pairs) {
        const row = lateBy.get(`${pair.memberId}:${pair.roundId}`);
        if (!row) {
          skipped.push({ ...pair, why: "not_late" });
          continue;
        }
        if (row.waiting) {
          skipped.push({ ...pair, why: "waiting" });
          continue;
        }
        const id = newId();
        await tx.insert(coopObligations).values({ id, spaceId: space.spaceId, roundId: row.round_id, memberId: row.member_id, kind: "penalty", amountMinor: BigInt(row.penalty), createdByUserId: space.userId });
        added.push({ id, memberId: row.member_id, roundId: row.round_id, amountMinor: row.penalty });
      }
      return { added, skipped };
    });
    for (const item of result.added) await this.spaces.record(space, space.spaceId, "coop.penalty.add", "coop_penalty", item.id, { memberId: item.memberId, roundId: item.roundId, amountMinor: item.amountMinor });
    return result;
  }

  /**
   * Waives what is still due on a penalty, with a reason. With one approver for corrections, at once; with two, the
   * first call asks and someone else's call agrees. The penalty stays; a cancelling row takes off what was due.
   */
  async waive(space: SpaceContext, penaltyId: string, raw: unknown) {
    this.assertGroup(space);
    const input = coopPenaltyWaiveSchema.parse(raw ?? {});
    const reason = input.reason ? plainText(input.reason, 200) : null;
    const today = dayIn(space.timeZone);
    const result = await this.spaceDb.run(space.spaceId, async (tx) => {
      const penalty = await this.lock(tx, space, penaltyId);
      const [open] = await tx.select().from(coopWaivers).where(and(eq(coopWaivers.obligationId, penalty.id), inArray(coopWaivers.status, ["requested", "waived"]))).limit(1);
      if (open?.status === "waived") return { state: "waived" as const, replayed: true, reason: open.reason };
      const due = penalty.charged - penalty.paid;
      if (due <= 0n) throw new ApiError("CONFLICT", "This penalty is already paid. To give the money back, undo the contribution that paid it.", 409);
      const approvers = await this.correctionApprovers(tx, space.spaceId, today);
      if (open) {
        if (approvers === 2 && open.requestedByUserId === space.userId) throw new ApiError("SPACE_FORBIDDEN", "The rules need someone else to agree to waive this.", 403);
        const cancelId = await this.cancel(tx, space, penalty, due, open.reason);
        await tx.update(coopWaivers).set({ status: "waived", decidedByUserId: space.userId, decidedAt: new Date(), cancelObligationId: cancelId }).where(eq(coopWaivers.id, open.id));
        return { state: "waived" as const, replayed: false, reason: open.reason };
      }
      if (!reason) invalid("reason", "Say why the penalty should be waived.");
      if (approvers === 2) {
        await tx.insert(coopWaivers).values({ id: newId(), spaceId: space.spaceId, obligationId: penalty.id, reason, requestedByUserId: space.userId });
        return { state: "requested" as const, replayed: false, reason };
      }
      const cancelId = await this.cancel(tx, space, penalty, due, reason);
      await tx.insert(coopWaivers).values({ id: newId(), spaceId: space.spaceId, obligationId: penalty.id, reason, requestedByUserId: space.userId, status: "waived", decidedByUserId: space.userId, decidedAt: new Date(), cancelObligationId: cancelId });
      return { state: "waived" as const, replayed: false, reason };
    });
    if (!result.replayed) await this.spaces.record(space, space.spaceId, result.state === "requested" ? "coop.penalty.waive_requested" : "coop.penalty.waive", "coop_penalty", penaltyId, { reason: result.reason });
    return { state: result.state, penalty: await this.one(space, penaltyId) };
  }

  /** Declines a request to waive a penalty (or takes back one's own request). The penalty stays owed. */
  async decline(space: SpaceContext, penaltyId: string, raw: unknown) {
    this.assertGroup(space);
    coopPenaltyDeclineSchema.parse(raw ?? {});
    await this.spaceDb.run(space.spaceId, async (tx) => {
      const penalty = await this.lock(tx, space, penaltyId);
      const [open] = await tx.select().from(coopWaivers).where(and(eq(coopWaivers.obligationId, penalty.id), eq(coopWaivers.status, "requested"))).limit(1);
      if (!open) throw new ApiError("CONFLICT", "Nobody has asked to waive this penalty.", 409);
      await tx.update(coopWaivers).set({ status: "declined", decidedByUserId: space.userId, decidedAt: new Date() }).where(eq(coopWaivers.id, open.id));
    });
    await this.spaces.record(space, space.spaceId, "coop.penalty.waive_declined", "coop_penalty", penaltyId, {});
    return { penalty: await this.one(space, penaltyId) };
  }

  private async one(space: SpaceContext, penaltyId: string) {
    const { items } = await this.spaceDb.run(space.spaceId, async (tx) => {
      const rows = rowsOf<PenaltyRow>(
        await tx.execute(sql`
          SELECT d.id, m.id AS member_id, m.member_no, m.name AS member_name, r.id AS round_id, r.number, r.due_on,
            o.amount_minor::text AS amount, d.charged::text AS charged, d.paid::text AS paid, au.display_name AS added_by, o.created_at AS added_at,
            w.id AS waiver_id, w.status AS waiver_status, w.reason AS waiver_reason, w.requested_by_user_id AS waiver_requested_by_user_id,
            wu.display_name AS waiver_requested_by, du.display_name AS waiver_decided_by
          FROM ${chargesFor(space.spaceId, "penalty")} d
          JOIN coop_obligations o ON o.id = d.id
          JOIN coop_rounds r ON r.id = d.round_id JOIN coop_members m ON m.id = d.member_id
          LEFT JOIN users au ON au.id = o.created_by_user_id
          LEFT JOIN coop_waivers w ON w.obligation_id = d.id AND w.status IN ('requested', 'waived')
          LEFT JOIN users wu ON wu.id = w.requested_by_user_id LEFT JOIN users du ON du.id = w.decided_by_user_id
          WHERE d.id = ${penaltyId}::uuid`),
      );
      return { items: rows.map((row) => penaltyView(row, space.userId)) };
    });
    return items[0]!;
  }

  /** A cancelling row for what is still due; the penalty and what was paid on it stay. */
  private async cancel(tx: DbExecutor, space: SpaceContext, penalty: { id: string; roundId: string; memberId: string }, due: bigint, reason: string) {
    const id = newId();
    await tx.insert(coopObligations).values({ id, spaceId: space.spaceId, roundId: penalty.roundId, memberId: penalty.memberId, kind: "penalty", amountMinor: -due, cancelsObligationId: penalty.id, reason: `Waived: ${reason}`.slice(0, 200), createdByUserId: space.userId });
    return id;
  }

  /** The penalty, with what is charged and paid. Waivers of one group go one at a time (the group's row is held). */
  private async lock(tx: DbExecutor, space: SpaceContext, penaltyId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(penaltyId)) throw notFound();
    await tx.select({ id: coopGroups.spaceId }).from(coopGroups).where(eq(coopGroups.spaceId, space.spaceId)).for("update").limit(1);
    const [row] = rowsOf<{ id: string; round_id: string; member_id: string; charged: string; paid: string }>(
      await tx.execute(sql`SELECT d.id, d.round_id, d.member_id, d.charged::text AS charged, d.paid::text AS paid FROM ${chargesFor(space.spaceId, "penalty")} d WHERE d.id = ${penaltyId}::uuid`),
    );
    if (!row) throw notFound();
    return { id: row.id, roundId: row.round_id, memberId: row.member_id, charged: BigInt(row.charged), paid: BigInt(row.paid) };
  }

  private async correctionApprovers(tx: DbExecutor, spaceId: string, today: string) {
    const [current] = await tx
      .select({ rules: coopRuleVersions.rules })
      .from(coopRuleVersions)
      .where(and(eq(coopRuleVersions.spaceId, spaceId), sql`${coopRuleVersions.effectiveFrom} <= ${today}::date`))
      .orderBy(desc(coopRuleVersions.effectiveFrom), desc(coopRuleVersions.version))
      .limit(1);
    return ((current?.rules as GroupRules | undefined)?.approvals?.corrections ?? 1) as 1 | 2;
  }

  private assertGroup(space: SpaceContext) {
    if (space.kind !== "group") throw spaceNotFound();
  }
}

function penaltyView(row: PenaltyRow, userId: string) {
  const due = BigInt(row.charged) - BigInt(row.paid);
  const waived = row.waiver_status === "waived";
  return {
    id: row.id,
    member: { id: row.member_id, memberNo: row.member_no, name: row.member_name },
    round: { id: row.round_id, number: row.number, dueOn: dayText(row.due_on) },
    amountMinor: row.amount,
    paidMinor: row.paid,
    dueMinor: (due > 0n ? due : 0n).toString(),
    status: waived ? ("waived" as const) : due > 0n ? ("owed" as const) : ("paid" as const),
    addedBy: row.added_by,
    addedAt: typeof row.added_at === "string" ? row.added_at : row.added_at.toISOString(),
    waiver: row.waiver_id
      ? { status: row.waiver_status as "requested" | "waived", reason: row.waiver_reason, requestedBy: row.waiver_requested_by, byMe: row.waiver_requested_by_user_id === userId, decidedBy: row.waiver_decided_by }
      : null,
  };
}

function invalid(field: string, message: string): never {
  throw new ApiError("VALIDATION_FAILED", message, 400, [{ field, message }]);
}

const notFound = () => new ApiError("NOT_FOUND", "That penalty was not found in this group.", 404);
const dayText = (value: string | Date) => (typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10));
