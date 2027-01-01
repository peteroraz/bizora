import { Inject, Injectable } from "@nestjs/common";
import { nextRounds, roundsUntil, type GroupRules, type ScheduleVersion } from "@bizora/contracts";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { coopGroups, coopRounds, coopRuleVersions, spaces } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { rowsOf } from "../pricing/rows.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { chargesFor, useAdvances } from "./allocations.js";
import { CoopLedgerService } from "./ledger.service.js";
import { penaltiesOwed, penaltiesToAdd } from "./penalty-queries.js";

/** At most this many rounds are made in one go (a group nobody opened for a long time catches up over a few calls). */
const MAX_MADE_AT_ONCE = 400;

/**
 * A group's rounds and what each member owes (ADR-134, CO3).
 *
 * A round is made on its due date: by the daily job, or when the group is opened, whichever comes first. It is made
 * with what each member owes: members who had joined by its date and hadn't left, at their own amount or the rules'.
 * Members on hold owe nothing for rounds made while they are on hold. Rounds and charges are kept unchanged; a charge
 * that no longer applies is cancelled by a row with the opposite amount.
 *
 * What is still owed is the charges less the money received for them. Money comes with CO5; until then nothing is
 * paid, and every charge for a round that has passed is owed.
 */
@Injectable()
export class CoopRoundsService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(CoopLedgerService) private readonly ledger: CoopLedgerService,
  ) {}

  /** Makes the rounds that have fallen due, with what each member owes. Safe to run any number of times. */
  async catchUp(spaceId: string, timeZone: string) {
    return this.spaceDb.run(spaceId, (tx) => this.catchUpIn(tx, spaceId, timeZone));
  }

  /** The daily job (Cloud Scheduler): every open group, each in its own time zone. */
  async catchUpAll() {
    const groups = await this.db.select({ id: spaces.id, timeZone: spaces.timeZone }).from(spaces).where(and(eq(spaces.kind, "group"), eq(spaces.status, "active")));
    let rounds = 0;
    for (const group of groups) rounds += await this.catchUp(group.id, group.timeZone).catch(() => 0);
    return { groups: groups.length, rounds };
  }

  async catchUpIn(tx: DbExecutor, spaceId: string, timeZone: string) {
    // One catch-up at a time per group: the group's row is held while rounds are numbered.
    const [group] = await tx.select({ roundsFrom: coopGroups.roundsFrom }).from(coopGroups).where(eq(coopGroups.spaceId, spaceId)).for("update").limit(1);
    if (!group) return 0;
    const today = dayIn(timeZone);
    const versions = await this.versions(tx, spaceId);
    const [last] = await tx.select({ number: coopRounds.number, dueOn: coopRounds.dueOn }).from(coopRounds).where(eq(coopRounds.spaceId, spaceId)).orderBy(desc(coopRounds.number)).limit(1);
    const due = roundsUntil(versions, today)
      .filter((round) => round.dueOn >= group.roundsFrom && (!last || round.dueOn > last.dueOn))
      .slice(0, MAX_MADE_AT_ONCE);
    let number = last?.number ?? 0;
    for (const round of due) {
      // The made rounds are the record: numbering carries on from the last one made.
      number = last ? number + 1 : round.number;
      const id = newId();
      const version = versions.find((item) => item.id === round.versionId)!;
      await tx.insert(coopRounds).values({ id, spaceId, number, dueOn: round.dueOn, ruleVersionId: round.versionId });
      await tx.execute(sql`
        INSERT INTO coop_obligations (id, space_id, round_id, member_id, kind, amount_minor)
        SELECT gen_random_uuid(), m.space_id, ${id}::uuid, m.id, 'contribution', coalesce(m.contribution_minor, ${BigInt((version.rules as unknown as GroupRules).contributionMinor)}::bigint)
        FROM coop_members m
        WHERE m.space_id = ${spaceId}::uuid AND m.joined_on <= ${round.dueOn}::date
          AND (m.status = 'active' OR (m.status = 'left' AND m.left_on > ${round.dueOn}::date))
        ON CONFLICT DO NOTHING`);
    }
    // Money members paid ahead pays the rounds just made (ADR-136).
    if (due.length) await useAdvances(tx, spaceId);
    return due.length;
  }

  /**
   * A member added with a join day in the past owes the rounds already made since then, as if they had been there.
   * Run in the same save as adding them.
   */
  async chargeNewMember(tx: DbExecutor, spaceId: string, memberId: string) {
    await tx.execute(sql`
      INSERT INTO coop_obligations (id, space_id, round_id, member_id, kind, amount_minor)
      SELECT gen_random_uuid(), r.space_id, r.id, m.id, 'contribution', coalesce(m.contribution_minor, (v.rules->>'contributionMinor')::bigint)
      FROM coop_rounds r
      JOIN coop_rule_versions v ON v.id = r.rule_version_id
      JOIN coop_members m ON m.id = ${memberId}::uuid AND m.space_id = r.space_id
      WHERE r.space_id = ${spaceId}::uuid AND r.due_on >= m.joined_on AND m.status = 'active'
      ON CONFLICT DO NOTHING`);
  }

  /**
   * A member who left: what is still due on rounds from the day they left is cancelled, by a row with the opposite
   * amount. What they already paid on those rounds stays paid.
   */
  async cancelAfterLeaving(tx: DbExecutor, spaceId: string, memberId: string, leftOn: string, userId: string) {
    await tx.execute(sql`
      INSERT INTO coop_obligations (id, space_id, round_id, member_id, kind, amount_minor, cancels_obligation_id, reason, created_by_user_id)
      SELECT gen_random_uuid(), ${spaceId}::uuid, d.round_id, d.member_id, d.kind, -(d.charged - d.paid), d.id, ${`Left the group on ${leftOn}`}, ${userId}::uuid
      FROM ${chargesFor(spaceId)} d JOIN coop_rounds r ON r.id = d.round_id
      WHERE d.member_id = ${memberId}::uuid AND r.due_on >= ${leftOn}::date AND d.charged - d.paid > 0
        AND NOT EXISTS (SELECT 1 FROM coop_obligations c WHERE c.cancels_obligation_id = d.id)`);
  }

  /** The rounds made so far, newest first, with what was expected; the next ones; and the arrears in short. */
  async list(space: SpaceContext, query: { before?: string }) {
    this.assertGroup(space);
    await this.catchUp(space.spaceId, space.timeZone);
    const today = dayIn(space.timeZone);
    const before = query.before && /^\d{1,6}$/.test(query.before) ? Number(query.before) : null;
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const [group] = await tx.select({ kind: coopGroups.kind, roundsFrom: coopGroups.roundsFrom }).from(coopGroups).where(eq(coopGroups.spaceId, space.spaceId)).limit(1);
      if (!group) throw spaceNotFound();
      const rows = rowsOf<{ id: string; number: number; due_on: string | Date; version: number; expected: string; paid: string; owing: number }>(
        await tx.execute(sql`
          SELECT r.id, r.number, r.due_on, v.version,
            coalesce(sum(d.charged), 0)::text AS expected, coalesce(sum(d.paid), 0)::text AS paid,
            count(d.id) FILTER (WHERE d.charged - d.paid > 0)::int AS owing
          FROM coop_rounds r JOIN coop_rule_versions v ON v.id = r.rule_version_id
          LEFT JOIN ${chargesFor(space.spaceId)} d ON d.round_id = r.id
          WHERE r.space_id = ${space.spaceId}::uuid ${before ? sql`AND r.number < ${before}` : sql``}
          GROUP BY r.id, v.version ORDER BY r.number DESC LIMIT 31`),
      );
      const page = rows.slice(0, 30);
      const collectors = group.kind === "rotating" ? await this.collectorsFor(tx, space.spaceId, page.map((row) => row.number)) : new Map<number, { memberNo: number; name: string }[]>();
      const [last] = await tx.select({ number: coopRounds.number, dueOn: coopRounds.dueOn }).from(coopRounds).where(eq(coopRounds.spaceId, space.spaceId)).orderBy(desc(coopRounds.number)).limit(1);
      const coming = await this.coming(tx, space.spaceId, today, last ?? null, 3);
      const comingCollectors = group.kind === "rotating" ? await this.collectorsFor(tx, space.spaceId, coming.map((round) => round.number)) : new Map();
      return {
        today,
        roundsFrom: group.roundsFrom,
        items: page.map((row) => ({
          id: row.id,
          number: row.number,
          dueOn: dayText(row.due_on),
          ruleVersion: row.version,
          expectedMinor: row.expected,
          paidMinor: row.paid,
          membersOwing: row.owing,
          collectors: collectors.get(row.number) ?? [],
        })),
        nextBefore: rows.length > 30 ? page.at(-1)!.number : null,
        coming: coming.map((round) => ({ ...round, collectors: comingCollectors.get(round.number) ?? [] })),
        arrears: await this.arrearsTotals(tx, space.spaceId, today),
      };
    });
  }

  /** One round: what each member owes for it, and who collects it in a rotating group. */
  async get(space: SpaceContext, roundId: string) {
    this.assertGroup(space);
    if (!/^[0-9a-f-]{36}$/i.test(roundId)) throw roundNotFound();
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const [round] = await tx
        .select({ id: coopRounds.id, number: coopRounds.number, dueOn: coopRounds.dueOn, version: coopRuleVersions.version, rules: coopRuleVersions.rules, kind: coopGroups.kind })
        .from(coopRounds)
        .innerJoin(coopRuleVersions, eq(coopRuleVersions.id, coopRounds.ruleVersionId))
        .innerJoin(coopGroups, eq(coopGroups.spaceId, coopRounds.spaceId))
        .where(and(eq(coopRounds.id, roundId), eq(coopRounds.spaceId, space.spaceId)))
        .limit(1);
      if (!round) throw roundNotFound();
      const lines = rowsOf<{ member_id: string; member_no: number; name: string; phone: string | null; status: string; owed: string; paid: string; cancelled_reason: string | null }>(
        await tx.execute(sql`
          SELECT m.id AS member_id, m.member_no, m.name, m.phone, m.status, sum(d.charged)::text AS owed, sum(d.paid)::text AS paid,
            (SELECT max(c.reason) FROM coop_obligations c WHERE c.cancels_obligation_id = any(array_agg(d.id))) AS cancelled_reason
          FROM ${chargesFor(space.spaceId)} d JOIN coop_members m ON m.id = d.member_id
          WHERE d.round_id = ${round.id}::uuid
          GROUP BY m.id ORDER BY m.member_no`),
      );
      const collectors = round.kind === "rotating" ? ((await this.collectorsFor(tx, space.spaceId, [round.number])).get(round.number) ?? []) : [];
      const today = dayIn(space.timeZone);
      return {
        round: {
          id: round.id,
          number: round.number,
          dueOn: round.dueOn,
          ruleVersion: round.version,
          contributionMinor: (round.rules as GroupRules).contributionMinor,
          passed: round.dueOn < today,
          expectedMinor: lines.reduce((sum, line) => sum + BigInt(line.owed), 0n).toString(),
          paidMinor: lines.reduce((sum, line) => sum + BigInt(line.paid), 0n).toString(),
          collectors,
        },
        members: lines.map((line) => ({
          memberId: line.member_id,
          memberNo: line.member_no,
          name: line.name,
          phone: line.phone,
          status: line.status,
          owedMinor: line.owed,
          paidMinor: line.paid,
          outstandingMinor: (BigInt(line.owed) - BigInt(line.paid)).toString(),
          cancelledReason: line.cancelled_reason,
        })),
      };
    });
  }

  /** Members behind on rounds that have passed, the most owed first, with phones to call (section 1.4, reports). */
  async arrears(space: SpaceContext) {
    this.assertGroup(space);
    await this.catchUp(space.spaceId, space.timeZone);
    const today = dayIn(space.timeZone);
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const [current] = await this.versionsIn(tx, space.spaceId, today);
      const grace = (current?.rules as GroupRules | undefined)?.penalty?.graceDays ?? 0;
      const rows = rowsOf<{ member_id: string; member_no: number; name: string; phone: string | null; status: string; owed: string; rounds: number; oldest: string | Date }>(
        await tx.execute(sql`
          SELECT m.id AS member_id, m.member_no, m.name, m.phone, m.status, sum(d.charged - d.paid)::text AS owed,
            count(*)::int AS rounds, min(r.due_on) AS oldest
          FROM ${chargesFor(space.spaceId)} d JOIN coop_rounds r ON r.id = d.round_id JOIN coop_members m ON m.id = d.member_id
          WHERE r.due_on < ${today}::date AND d.charged - d.paid > 0
          GROUP BY m.id
          ORDER BY sum(d.charged - d.paid) DESC, m.member_no`),
      );
      return {
        today,
        graceDays: grace,
        totals: await this.arrearsTotals(tx, space.spaceId, today),
        items: rows.map((row) => {
          const oldest = dayText(row.oldest);
          return {
            memberId: row.member_id,
            memberNo: row.member_no,
            name: row.name,
            phone: row.phone,
            status: row.status,
            outstandingMinor: row.owed,
            rounds: row.rounds,
            oldestDueOn: oldest,
            // Past the rules' days of grace: a penalty may apply. It is never added by itself.
            pastGrace: addDaysText(oldest, grace) < today,
          };
        }),
      };
    });
  }

  /** One member's rounds in short, for their page: the five numbers (with what they paid ahead) and their next round. */
  async forMember(tx: DbExecutor, space: SpaceContext, memberId: string) {
    const today = dayIn(space.timeZone);
    const numbers = await this.numbersIn(tx, space.spaceId, space.timeZone, memberId);
    const [last] = await tx.select({ number: coopRounds.number, dueOn: coopRounds.dueOn }).from(coopRounds).where(eq(coopRounds.spaceId, space.spaceId)).orderBy(desc(coopRounds.number)).limit(1);
    const [next] = await this.coming(tx, space.spaceId, today, last ?? null, 1);
    return { ...numbers, next: next ?? null };
  }

  /**
   * The five numbers (section 1.4): expected so far, reported and not yet checked, verified, still outstanding, and
   * the money available by where it is held. For the group, or for one member (with what they paid ahead).
   */
  async numbersIn(tx: DbExecutor, spaceId: string, timeZone: string, memberId?: string) {
    const today = dayIn(timeZone);
    const who = memberId ? sql`AND d.member_id = ${memberId}::uuid` : sql``;
    const [owed] = rowsOf<{ expected: string; outstanding: string }>(
      await tx.execute(sql`
        SELECT coalesce(sum(d.charged), 0)::text AS expected, coalesce(sum(greatest(d.charged - d.paid, 0)), 0)::text AS outstanding
        FROM (SELECT o.id, o.member_id,
            o.amount_minor + coalesce((SELECT sum(c.amount_minor) FROM coop_obligations c WHERE c.cancels_obligation_id = o.id), 0) AS charged,
            coalesce((SELECT sum(a.amount_minor) FROM coop_allocations a WHERE a.obligation_id = o.id), 0) AS paid
          FROM coop_obligations o JOIN coop_rounds r ON r.id = o.round_id
          WHERE o.space_id = ${spaceId}::uuid AND o.cancels_obligation_id IS NULL AND o.kind = 'contribution' AND r.due_on <= ${today}::date) d
        WHERE true ${who}`),
    );
    const [money] = rowsOf<{ reported: string; verified: string; ahead: string }>(
      await tx.execute(sql`
        SELECT coalesce(sum(c.amount_minor) FILTER (WHERE c.status = 'reported'), 0)::text AS reported,
          coalesce(sum(c.amount_minor) FILTER (WHERE c.status = 'verified'), 0)::text AS verified,
          coalesce((SELECT sum(a.amount_minor) FROM coop_allocations a JOIN coop_collections x ON x.id = a.collection_id
            WHERE a.space_id = ${spaceId}::uuid AND a.kind = 'advance' ${memberId ? sql`AND x.member_id = ${memberId}::uuid` : sql``}), 0)::text AS ahead
        FROM coop_collections c WHERE c.space_id = ${spaceId}::uuid ${memberId ? sql`AND c.member_id = ${memberId}::uuid` : sql``}`),
    );
    const numbers = { expectedMinor: owed!.expected, reportedMinor: money!.reported, verifiedMinor: money!.verified, outstandingMinor: owed!.outstanding, aheadMinor: money!.ahead };
    // Penalties are their own charges, beside the five numbers (ADR-137).
    const owedPenalties = await penaltiesOwed(tx, spaceId, memberId);
    if (memberId) return { ...numbers, penaltiesOwedMinor: owedPenalties.owedMinor };
    const balances = await this.ledger.balances(tx, spaceId);
    const toAdd = (await penaltiesToAdd(tx, spaceId, today)).filter((row) => !row.waiting).length;
    // Hand-overs waiting to be confirmed (ADR-141).
    const [handovers] = rowsOf<{ count: number; minor: string }>(
      await tx.execute(sql`SELECT count(*)::int AS count, coalesce(sum(amount_minor), 0)::text AS minor FROM coop_handovers WHERE space_id = ${spaceId}::uuid AND status = 'reported'`),
    );
    return {
      ...numbers,
      handovers: { waiting: handovers?.count ?? 0, waitingMinor: handovers?.minor ?? "0" },
      penalties: { owedMinor: owedPenalties.owedMinor, owed: owedPenalties.count, toAdd },
      available: {
        totalMinor: balances.heldMinor.toString(),
        bankMinor: balances.places.bank.toString(),
        treasurerMinor: balances.places.treasurer.toString(),
        collectorsMinor: balances.places.collectors.reduce((sum, item) => sum + item.heldMinor, 0n).toString(),
      },
    };
  }

  /** For the group's page: the last round made, the next one, and the arrears in short. */
  async summaryIn(tx: DbExecutor, spaceId: string, timeZone: string) {
    const today = dayIn(timeZone);
    const [last] = await tx.select({ id: coopRounds.id, number: coopRounds.number, dueOn: coopRounds.dueOn }).from(coopRounds).where(eq(coopRounds.spaceId, spaceId)).orderBy(desc(coopRounds.number)).limit(1);
    const [next] = await this.coming(tx, spaceId, today, last ?? null, 1);
    return { last: last ?? null, next: next ?? null, arrears: await this.arrearsTotals(tx, spaceId, today), numbers: await this.numbersIn(tx, spaceId, timeZone) };
  }

  /** The next rounds after today and after the last one made, numbered on from it. */
  private async coming(tx: DbExecutor, spaceId: string, today: string, last: { number: number; dueOn: string } | null, count: number) {
    const versions = await this.versions(tx, spaceId);
    const [group] = await tx.select({ roundsFrom: coopGroups.roundsFrom }).from(coopGroups).where(eq(coopGroups.spaceId, spaceId)).limit(1);
    const after = last && last.dueOn > today ? last.dueOn : today;
    const upcoming = nextRounds(versions, after, count + 1).filter((round) => !group || round.dueOn >= group.roundsFrom);
    const expected = await this.expectedNext(tx, spaceId, versions, upcoming.map((round) => round.versionId));
    return upcoming.slice(0, count).map((round, index) => ({ number: last ? last.number + index + 1 : round.number, dueOn: round.dueOn, expectedMinor: expected[index] ?? "0" }));
  }

  /** What a coming round should bring in from today's members, at each one's own amount or the rules'. */
  private async expectedNext(tx: DbExecutor, spaceId: string, versions: ScheduleVersion[], versionIds: string[]) {
    const [row] = rowsOf<{ own: string; plain: number }>(
      await tx.execute(sql`SELECT coalesce(sum(contribution_minor), 0)::text AS own, count(*) FILTER (WHERE contribution_minor IS NULL)::int AS plain FROM coop_members WHERE space_id = ${spaceId}::uuid AND status = 'active'`),
    );
    return versionIds.map((id) => {
      const rules = versions.find((version) => version.id === id)?.rules as GroupRules | undefined;
      return (BigInt(row?.own ?? "0") + BigInt(row?.plain ?? 0) * BigInt(rules?.contributionMinor ?? "0")).toString();
    });
  }

  /** In a rotating group, who collects each round: the members whose places in the payout order fall in it. */
  private async collectorsFor(tx: DbExecutor, spaceId: string, numbers: number[]) {
    const out = new Map<number, { memberNo: number; name: string }[]>();
    if (!numbers.length) return out;
    const versions = await this.versions(tx, spaceId);
    const perRound = Math.max(1, Number((versions.at(-1)?.rules as GroupRules | undefined)?.payoutsPerRound ?? 1));
    const members = rowsOf<{ member_no: number; name: string; payout_position: number }>(
      await tx.execute(sql`SELECT member_no, name, payout_position FROM coop_members WHERE space_id = ${spaceId}::uuid AND status <> 'left' AND payout_position IS NOT NULL`),
    );
    for (const number of numbers) {
      const first = (number - 1) * perRound + 1;
      out.set(
        number,
        members
          .filter((member) => member.payout_position >= first && member.payout_position < first + perRound)
          .sort((a, b) => a.payout_position - b.payout_position)
          .map((member) => ({ memberNo: member.member_no, name: member.name })),
      );
    }
    return out;
  }

  /** Arrears in short: how much is owed for rounds that have passed, and by how many members. */
  private async arrearsTotals(tx: DbExecutor, spaceId: string, today: string) {
    const [row] = rowsOf<{ owed: string | null; members: number }>(
      await tx.execute(sql`
        SELECT sum(owed)::text AS owed, count(*)::int AS members FROM (
          SELECT d.member_id, sum(d.charged - d.paid) AS owed FROM ${chargesFor(spaceId)} d JOIN coop_rounds r ON r.id = d.round_id
          WHERE r.due_on < ${today}::date AND d.charged - d.paid > 0 GROUP BY d.member_id) owing`),
    );
    return { outstandingMinor: row?.owed ?? "0", members: row?.members ?? 0 };
  }

  private async versions(tx: DbExecutor, spaceId: string): Promise<ScheduleVersion[]> {
    const rows = await tx
      .select({ id: coopRuleVersions.id, version: coopRuleVersions.version, effectiveFrom: coopRuleVersions.effectiveFrom, rules: coopRuleVersions.rules })
      .from(coopRuleVersions)
      .where(eq(coopRuleVersions.spaceId, spaceId))
      .orderBy(asc(coopRuleVersions.version));
    return rows.map((row) => ({ ...row, rules: row.rules as unknown as ScheduleVersion["rules"] & GroupRules }));
  }

  /** The version in force on a day: the latest from that day or before. */
  private async versionsIn(tx: DbExecutor, spaceId: string, day: string) {
    return tx
      .select({ rules: coopRuleVersions.rules })
      .from(coopRuleVersions)
      .where(and(eq(coopRuleVersions.spaceId, spaceId), sql`${coopRuleVersions.effectiveFrom} <= ${day}::date`))
      .orderBy(desc(coopRuleVersions.effectiveFrom), desc(coopRuleVersions.version))
      .limit(1);
  }

  private assertGroup(space: SpaceContext) {
    if (space.kind !== "group") throw spaceNotFound();
  }
}

const roundNotFound = () => new ApiError("NOT_FOUND", "That round was not found in this group.", 404);
const dayText = (value: string | Date) => (typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10));
const addDaysText = (day: string, days: number) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + days)).toISOString().slice(0, 10);
