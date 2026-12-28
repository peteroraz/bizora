import { Inject, Injectable } from "@nestjs/common";
import {
  coopMemberCreateSchema,
  coopMemberImportSchema,
  coopMemberUpdateSchema,
  normalizePhoneToE164,
  parseMemberList,
  memberKey,
  phoneCountryFor,
  spaceInviteRequestSchema,
  spaceMemberChangeSchema,
  type CoopMemberStatus,
} from "@bizora/contracts";
import { and, asc, eq, gt, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { coopGroups, coopMemberPrivate, coopMembers, spaceInvites, spaceMembers, spacePlans } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { plainText } from "../evidence/clean-receipt.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { SpacesService } from "../spaces/spaces.service.js";
import { CoopRoundsService } from "./rounds.service.js";

type MemberRow = typeof coopMembers.$inferSelect;

/** Officers who check money: a group records contributions only once it has one besides the owner (owner, 16 Dec). */
const CHECKING_ROLES = ["chairman", "treasurer"] as const;

/** Days before 2000 are typing mistakes. */
const EARLIEST_DAY = "2000-01-01";

/** What a member pays and when they collect are money terms: only the owner sets them (ADR-133). */
const MONEY_TERMS = "coop.rules.manage";

function invalid(field: string, message: string): never {
  throw new ApiError("VALIDATION_FAILED", message, 400, [{ field, message }]);
}

type Band = { code: string; name: string; members: number; collectors: number };
/** The smallest band that fits this many members, or null when none does. */
const fitting = (bands: Band[], members: number) => bands.find((band) => band.members >= members) ?? null;

const view = (row: MemberRow) => ({
  id: row.id,
  memberNo: row.memberNo,
  name: row.name,
  phone: row.phone,
  linked: Boolean(row.userId),
  status: row.status,
  joinedOn: row.joinedOn,
  leftOn: row.leftOn,
  contributionMinor: row.contributionMinor?.toString() ?? null,
  payoutPosition: row.payoutPosition,
});

/**
 * A group's members (ADR-132, CO2): the register, with numbers in the order they were added. The owner and secretary
 * add and change members; every officer sees them. Members are never deleted, only marked as left. The group's plan
 * band follows its size (section 1.5): the smallest band that fits, and none past the largest.
 */
@Injectable()
export class CoopMembersService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(CoopRoundsService) private readonly rounds: CoopRoundsService,
  ) {}

  async list(space: SpaceContext, query: { status?: string; q?: string }) {
    this.assertGroup(space);
    const status = (["active", "on_hold", "left"] as const).find((value) => value === query.status);
    const search = query.q?.trim().slice(0, 60);
    const found = await this.spaceDb.run(space.spaceId, async (tx) => {
      const rows = await tx
        .select()
        .from(coopMembers)
        .where(
          and(
            eq(coopMembers.spaceId, space.spaceId),
            status ? eq(coopMembers.status, status) : undefined,
            search ? or(ilike(coopMembers.name, `%${search.replace(/[%_\\]/g, "\\$&")}%`), ilike(coopMembers.phone, `%${search.replace(/\D/g, "").replace(/^0+/, "") || "~"}%`), sql`${coopMembers.memberNo}::text = ${search}`) : undefined,
          ),
        )
        .orderBy(asc(coopMembers.memberNo))
        .limit(1000);
      return { items: rows.map(view), counts: await this.counts(tx, space.spaceId) };
    });
    // The plan is looked up after the group's own records, outside its transaction.
    const bands = await this.bands();
    return { ...found, plan: fitting(bands, Math.max(1, found.counts.active + found.counts.on_hold)), largest: bands.at(-1)?.members ?? null };
  }

  async get(space: SpaceContext, memberId: string) {
    this.assertGroup(space);
    await this.rounds.catchUp(space.spaceId, space.timeZone);
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const row = await this.member(tx, space, memberId);
      const rounds = await this.rounds.forMember(tx, space, row.id);
      const keeps = await this.keepsPrivate(tx, space.spaceId);
      const canPrivate = keeps && space.permissions.includes("coop.members.private");
      const [privateRow] = canPrivate ? await tx.select().from(coopMemberPrivate).where(eq(coopMemberPrivate.memberId, row.id)).limit(1) : [];
      return { member: { ...view(row), nextOfKin: canPrivate ? (privateRow?.nextOfKin ?? null) : undefined }, keepsPrivateDetails: keeps, canSeePrivate: canPrivate, rounds };
    });
  }

  async add(space: SpaceContext, raw: unknown) {
    this.assertGroup(space);
    const input = coopMemberCreateSchema.parse(raw ?? {});
    this.assertMoneyTerms(space, input);
    // Rounds due by now are made first, with the members as they are before this change (ADR-134).
    await this.rounds.catchUp(space.spaceId, space.timeZone);
    const phone = this.phone(space, input.phone);
    if (input.joinedOn) this.assertDay(space, "joinedOn", input.joinedOn);
    const bands = await this.bands();
    const added = await this.spaceDb.run(space.spaceId, async (tx) => {
      // The group's row first, so the same member sent twice at once waits here and then finds the first one.
      await tx.select({ id: coopGroups.spaceId }).from(coopGroups).where(eq(coopGroups.spaceId, space.spaceId)).for("update").limit(1);
      if (input.id) {
        // Added already (the phone sent it twice): the same member, unchanged.
        const [existing] = await tx.select().from(coopMembers).where(and(eq(coopMembers.id, input.id), eq(coopMembers.spaceId, space.spaceId))).limit(1);
        if (existing) return { row: existing, created: false };
      }
      const next = await this.makeRoom(tx, space, 1, bands);
      if (input.payoutPosition) await this.assertPlaceFree(tx, space, input.payoutPosition, null);
      const [row] = await tx
        .insert(coopMembers)
        .values({
          id: input.id ?? newId(),
          spaceId: space.spaceId,
          memberNo: next,
          name: plainText(input.name, 120),
          phone,
          joinedOn: input.joinedOn ?? dayIn(space.timeZone),
          contributionMinor: input.contributionMinor ? BigInt(input.contributionMinor) : null,
          payoutPosition: input.payoutPosition ?? null,
          createdByUserId: space.userId,
        })
        .returning();
      // Joined before rounds already made: they owe those too (ADR-134).
      await this.rounds.chargeNewMember(tx, space.spaceId, row!.id);
      return { row: row!, created: true };
    }).catch((error: unknown) => {
      // An id already used elsewhere (another group's member): never a second member with it.
      const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
      if (code === "23505") throw new ApiError("CONFLICT", "That member id was already used. Try again.", 409);
      throw error;
    });
    if (added.created) await this.spaces.record(space, space.spaceId, "group.member.added", "coop_member", added.row.id, { memberNo: added.row.memberNo });
    return { member: view(added.row), created: added.created };
  }

  /**
   * A pasted list (from WhatsApp or a note). Lines with a phone that isn't a real number, or no name, are reported and
   * left out, never guessed. With dryRun, nothing is saved: the screen shows what would be added first.
   */
  async import(space: SpaceContext, raw: unknown) {
    this.assertGroup(space);
    const input = coopMemberImportSchema.parse(raw ?? {});
    const parsed = parseMemberList(input.text, phoneCountryFor(space.currency), normalizePhoneToE164);
    // Members already in the group (the same list pasted again, say after the network dropped) are shown, not added.
    const known = new Set(
      (await this.spaceDb.run(space.spaceId, (tx) => tx.select({ name: coopMembers.name, phone: coopMembers.phone }).from(coopMembers).where(eq(coopMembers.spaceId, space.spaceId)))).map((row) =>
        memberKey(row.name, row.phone),
      ),
    );
    const fresh = parsed.members.filter((member) => !known.has(memberKey(plainText(member.name, 120), member.phone)));
    const problems = [
      ...parsed.problems,
      ...parsed.members.filter((member) => !fresh.includes(member)).map((member) => ({ line: member.line, text: [member.name, member.phone].filter(Boolean).join(" "), problem: "already_in" as const })),
    ].sort((a, b) => a.line - b.line);
    if (input.dryRun || fresh.length === 0) return { added: [], members: fresh, problems, saved: false };
    if (input.joinedOn) this.assertDay(space, "joinedOn", input.joinedOn);
    const joinedOn = input.joinedOn ?? dayIn(space.timeZone);
    await this.rounds.catchUp(space.spaceId, space.timeZone);
    const bands = await this.bands();
    const added = await this.spaceDb.run(space.spaceId, async (tx) => {
      const first = await this.makeRoom(tx, space, fresh.length, bands);
      const rows = fresh.map((member, index) => ({
        id: newId(),
        spaceId: space.spaceId,
        memberNo: first + index,
        name: plainText(member.name, 120),
        phone: member.phone,
        joinedOn,
        createdByUserId: space.userId,
      }));
      const saved = await tx.insert(coopMembers).values(rows).returning();
      for (const member of saved) await this.rounds.chargeNewMember(tx, space.spaceId, member.id);
      return saved;
    });
    await this.spaces.record(space, space.spaceId, "group.members.imported", "space", space.spaceId, { added: added.length, problems: problems.length });
    return { added: added.map(view), members: fresh, problems, saved: true };
  }

  async update(space: SpaceContext, memberId: string, raw: unknown) {
    this.assertGroup(space);
    const input = coopMemberUpdateSchema.parse(raw ?? {});
    this.assertMoneyTerms(space, input);
    if (input.leftOn) this.assertDay(space, "leftOn", input.leftOn);
    await this.rounds.catchUp(space.spaceId, space.timeZone);
    const phone = input.phone === undefined ? undefined : this.phone(space, input.phone);
    if (input.nextOfKin !== undefined && !space.permissions.includes("coop.members.private")) {
      throw new ApiError("FORBIDDEN", "Only the owner and the treasurer keep a member's next of kin.", 403);
    }
    const bands = await this.bands();
    const changed = await this.spaceDb.run(space.spaceId, async (tx) => {
      const row = await this.member(tx, space, memberId);
      const status: CoopMemberStatus = input.status ?? row.status;
      // Coming back from "left" takes a place in the plan again.
      if (row.status === "left" && status !== "left") await this.makeRoom(tx, space, 1, bands);
      const leftOn = status === "left" ? (input.leftOn ?? row.leftOn ?? dayIn(space.timeZone)) : null;
      if (leftOn && leftOn < row.joinedOn) invalid("leftOn", "The day they left can't be before they joined.");
      // Someone who leaves gives up their place in the payout order; two members never share one.
      let payoutPosition = input.payoutPosition;
      if (status === "left") payoutPosition = null;
      else if (payoutPosition) await this.assertPlaceFree(tx, space, payoutPosition, row.id);
      else if (payoutPosition === undefined && row.status === "left" && row.payoutPosition) payoutPosition = null;
      const [updated] = await tx
        .update(coopMembers)
        .set({
          name: input.name !== undefined ? plainText(input.name, 120) : undefined,
          phone,
          status,
          leftOn,
          contributionMinor: input.contributionMinor === undefined ? undefined : input.contributionMinor ? BigInt(input.contributionMinor) : null,
          payoutPosition,
          updatedAt: new Date(),
        })
        .where(eq(coopMembers.id, row.id))
        .returning();
      if (input.nextOfKin !== undefined) {
        if (!(await this.keepsPrivate(tx, space.spaceId))) invalid("nextOfKin", "This group doesn't keep members' next of kin. The owner can turn it on in the group's details.");
        const nextOfKin = input.nextOfKin?.name.trim()
          ? { name: plainText(input.nextOfKin.name, 120), phone: input.nextOfKin.phone?.trim() || null, relationship: input.nextOfKin.relationship ? plainText(input.nextOfKin.relationship, 60) : null }
          : null;
        await tx
          .insert(coopMemberPrivate)
          .values({ memberId: row.id, spaceId: space.spaceId, nextOfKin })
          .onConflictDoUpdate({ target: coopMemberPrivate.memberId, set: { nextOfKin, updatedAt: new Date() } });
      }
      // Leaving: charges for rounds from the day they left are cancelled (ADR-134).
      if (updated!.status === "left" && updated!.leftOn && row.status !== "left") await this.rounds.cancelAfterLeaving(tx, space.spaceId, row.id, updated!.leftOn, space.userId);
      return { before: row, after: updated! };
    });
    // The log says what changed, not the private details themselves.
    await this.spaces.record(space, space.spaceId, "group.member.changed", "coop_member", changed.after.id, {
      fields: Object.keys(input),
      status: changed.before.status !== changed.after.status ? { from: changed.before.status, to: changed.after.status } : undefined,
    });
    return this.get(space, memberId);
  }

  /** The group's officers with accounts, the invites not yet answered, and whether money can be checked yet. */
  async officers(space: SpaceContext) {
    this.assertGroup(space);
    const { members, invites } = await this.spaces.members(space);
    return { members, invites, ready: await this.officersReady(space.spaceId) };
  }

  /** An invite link for an officer. Collectors are limited by the group's plan band. */
  async inviteOfficer(space: SpaceContext, raw: unknown) {
    this.assertGroup(space);
    const input = spaceInviteRequestSchema.parse(raw ?? {});
    if (input.role === "collector") await this.assertCollectorRoom(space);
    return this.spaces.invite(space, input, { collectorsChecked: true });
  }

  /** Changes an officer's role. Making someone a collector is limited by the plan band, like an invite. */
  async changeOfficerRole(space: SpaceContext, officerId: string, raw: unknown) {
    this.assertGroup(space);
    const input = spaceMemberChangeSchema.parse(raw ?? {});
    if (input.role === "collector") await this.assertCollectorRoom(space, officerId);
    return this.spaces.changeRole(space, officerId, input, { collectorsChecked: true });
  }

  /** Active collectors (besides `except`) and open collector invites must leave room for one more. */
  private async assertCollectorRoom(space: SpaceContext, except?: string) {
    const { plan } = await this.list(space, {});
    const allowed = plan?.collectors ?? 0;
    const taken = await this.spaceDb.run(space.spaceId, async (tx) => {
      const [members] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(spaceMembers)
        .where(and(eq(spaceMembers.spaceId, space.spaceId), eq(spaceMembers.role, "collector"), eq(spaceMembers.status, "active"), except && /^[0-9a-f-]{36}$/i.test(except) ? ne(spaceMembers.id, except) : undefined));
      const [open] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(spaceInvites)
        .where(and(eq(spaceInvites.spaceId, space.spaceId), eq(spaceInvites.role, "collector"), isNull(spaceInvites.acceptedAt), isNull(spaceInvites.revokedAt), gt(spaceInvites.expiresAt, new Date())));
      return (members?.n ?? 0) + (open?.n ?? 0);
    });
    if (taken >= allowed) {
      throw new ApiError("PLAN_LIMIT", `The group's plan has room for ${allowed} collector${allowed === 1 ? "" : "s"}. Remove one, or cancel an invite not yet answered.`, 402, [{ field: "role", message: `${taken}/${allowed}` }]);
    }
  }

  /** Whether the group has an officer who checks money besides the owner, with an account (owner's decision, 16 Dec). */
  async officersReady(spaceId: string) {
    const [found] = await this.spaceDb.run(spaceId, (tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(spaceMembers)
        .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.status, "active"), inArray(spaceMembers.role, [...CHECKING_ROLES]))),
    );
    return (found?.n ?? 0) > 0;
  }

  /** For recording money (CO5): refused until the group has its second officer. */
  async assertOfficersReady(spaceId: string) {
    if (!(await this.officersReady(spaceId))) {
      throw new ApiError("NEEDS_SECOND_OFFICER", "Add a treasurer or chairman first: a group needs two officers before it records money.", 409);
    }
  }

  /** Only the owner sets or changes what a member pays and their place in the payout order. */
  private assertMoneyTerms(space: SpaceContext, input: { contributionMinor?: string | null; payoutPosition?: number | null }) {
    if ((input.contributionMinor !== undefined || input.payoutPosition !== undefined) && !space.permissions.includes(MONEY_TERMS)) {
      throw new ApiError("SPACE_FORBIDDEN", "Only the owner sets what a member pays and their place in the payout order.", 403);
    }
  }

  /** A day for joining or leaving: not in the future in the group's time zone, and not before 2000. */
  private assertDay(space: SpaceContext, field: string, day: string) {
    if (day > dayIn(space.timeZone)) invalid(field, "That day hasn't come yet.");
    if (day < EARLIEST_DAY) invalid(field, "Check the date: it is before the year 2000.");
  }

  /** No two members who haven't left share a place in the payout order. */
  private async assertPlaceFree(tx: DbExecutor, space: SpaceContext, position: number, except: string | null) {
    // Held while checking, so two officers giving out the same place at once can't both succeed.
    await tx.select({ id: coopGroups.spaceId }).from(coopGroups).where(eq(coopGroups.spaceId, space.spaceId)).for("update").limit(1);
    const [taken] = await tx
      .select({ memberNo: coopMembers.memberNo, name: coopMembers.name })
      .from(coopMembers)
      .where(and(eq(coopMembers.spaceId, space.spaceId), eq(coopMembers.payoutPosition, position), ne(coopMembers.status, "left"), except ? ne(coopMembers.id, except) : undefined))
      .limit(1);
    if (taken) invalid("payoutPosition", `No. ${taken.memberNo} ${taken.name} already has place ${position}. Choose another, or change theirs first.`);
  }

  async counts(tx: DbExecutor, spaceId: string) {
    const rows = await tx.select({ status: coopMembers.status, n: sql<number>`count(*)::int` }).from(coopMembers).where(eq(coopMembers.spaceId, spaceId)).groupBy(coopMembers.status);
    const counts = { active: 0, on_hold: 0, left: 0 };
    for (const row of rows) counts[row.status] = row.n;
    return counts;
  }

  /**
   * Holds the group's row while numbers are taken, checks the plan has room for `more` members (those who haven't
   * left), and returns the next member number. The bands are read before the transaction, so it holds one connection.
   */
  private async makeRoom(tx: DbExecutor, space: SpaceContext, more: number, bands: Band[]) {
    const [group] = await tx.select({ id: coopGroups.spaceId }).from(coopGroups).where(eq(coopGroups.spaceId, space.spaceId)).for("update").limit(1);
    if (!group) throw spaceNotFound();
    const [{ staying, last }] = (await tx
      .select({ staying: sql<number>`count(*) filter (where ${coopMembers.status} <> 'left')::int`, last: sql<number>`coalesce(max(${coopMembers.memberNo}), 0)::int` })
      .from(coopMembers)
      .where(eq(coopMembers.spaceId, space.spaceId))) as [{ staying: number; last: number }];
    if (!fitting(bands, staying + more)) {
      const largest = bands.at(-1)?.members;
      throw new ApiError("PLAN_LIMIT", largest ? `A group can have up to ${largest} members on Bukzora for now. This would make ${staying + more}.` : "Groups aren't open yet.", 402, [
        { field: "members", message: `${staying + more}/${largest ?? 0}` },
      ]);
    }
    return last + 1;
  }

  /** The group plans (section 1.5), smallest first: each a member band with its collectors. */
  private async bands(): Promise<Band[]> {
    const rows = await this.db.select({ code: spacePlans.code, name: spacePlans.name, limits: spacePlans.limits }).from(spacePlans).where(and(eq(spacePlans.product, "cooperatives"), eq(spacePlans.retired, false)));
    return rows
      .map((row) => ({ code: row.code, name: row.name, members: Number(row.limits.members ?? 0), collectors: Number(row.limits.collectors ?? 0) }))
      .sort((a, b) => a.members - b.members);
  }

  private phone(space: SpaceContext, raw: string | null | undefined) {
    if (raw === undefined) return undefined;
    if (!raw?.trim()) return null;
    const phone = normalizePhoneToE164(raw, phoneCountryFor(space.currency));
    if (!phone) invalid("phone", "That isn't a phone number. Check it, or leave it empty.");
    return phone;
  }

  private async member(tx: DbExecutor, space: SpaceContext, memberId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(memberId)) throw new ApiError("NOT_FOUND", "That member was not found in this group.", 404);
    const [row] = await tx.select().from(coopMembers).where(and(eq(coopMembers.id, memberId), eq(coopMembers.spaceId, space.spaceId))).limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "That member was not found in this group.", 404);
    return row;
  }

  private async keepsPrivate(tx: DbExecutor, spaceId: string) {
    const [group] = await tx.select({ keep: coopGroups.keepPrivateDetails }).from(coopGroups).where(eq(coopGroups.spaceId, spaceId)).limit(1);
    return group?.keep === true;
  }

  private assertGroup(space: SpaceContext) {
    if (space.kind !== "group") throw spaceNotFound();
  }
}
