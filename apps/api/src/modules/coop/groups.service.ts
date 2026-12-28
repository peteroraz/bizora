import { Inject, Injectable } from "@nestjs/common";
import {
  groupCreateSchema,
  groupKindFor,
  groupRuleChangeSchema,
  groupRulesSchema,
  groupUpdateSchema,
  normalizeRules,
  rulesProblems,
  type GroupKind,
  type GroupLabel,
  type GroupRules,
} from "@bizora/contracts";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { coopGroups, coopRuleVersions, spaceMembers, spaces } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { plainText } from "../evidence/clean-receipt.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn, SpaceEntitlementsService } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { SpacesService } from "../spaces/spaces.service.js";
import { CoopMembersService } from "./members.service.js";
import { CoopRoundsService } from "./rounds.service.js";

/** Rounds before this many days ago were settled before the group came to Bukzora, and aren't counted (ADR-134). */
const ROUNDS_LOOK_BACK_DAYS = 31;

type Actor = { userId: string; correlationId: string; ip?: string | null; userAgent?: string | null };
type Profile = { description?: string | null; state?: string | null; area?: string | null; contactName?: string | null; contactPhone?: string | null; registrationNo?: string | null; showMemberNames?: boolean };

const text = (value: string | null | undefined, max: number) => (value ? plainText(value, max) || null : null);

function invalid(problems: { field: string; message: string }[]): never {
  throw new ApiError("VALIDATION_FAILED", problems[0]?.message ?? "Check the rules.", 400, problems);
}

/** The rules as saved: checked against the kind, the other-rules text cleaned. */
function cleanRules(kind: GroupKind, raw: GroupRules): GroupRules {
  const rules = normalizeRules(groupRulesSchema.parse(raw));
  const problems = rulesProblems(kind, rules);
  if (problems.length > 0) invalid(problems);
  return { ...rules, otherRules: text(rules.otherRules, 2000) };
}

/**
 * Groups (ADR-131, CO1): a profile and rules on a space of kind "group". Starting a group needs Cooperatives switched
 * on for the person (the pilot). The person who starts it is its owner. Rules are versions from a date: a change never
 * rewrites what applied before.
 */
@Injectable()
export class GroupsService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(SpaceEntitlementsService) private readonly entitlements: SpaceEntitlementsService,
    @Inject(CoopMembersService) private readonly members: CoopMembersService,
    @Inject(CoopRoundsService) private readonly rounds: CoopRoundsService,
  ) {}

  async create(actor: Actor, raw: unknown) {
    await this.entitlements.assertFeature(actor.userId, "cooperatives");
    const input = groupCreateSchema.parse(raw ?? {});
    const kind = groupKindFor(input.label, input.kind);
    if (!kind) invalid([{ field: "kind", message: "Choose how the money works: rotating or savings." }]);
    const rules = cleanRules(kind, input.rules);
    const profile = this.profile(input);
    const lookBack = new Date(Date.parse(`${dayIn(input.timeZone)}T00:00:00Z`) - ROUNDS_LOOK_BACK_DAYS * 86_400_000).toISOString().slice(0, 10);
    const roundsFrom = rules.startOn > lookBack ? rules.startOn : lookBack;
    const created = await this.spaces.create(actor, { kind: "group", name: plainText(input.name, 120), currency: input.currency, timeZone: input.timeZone }, async (tx, spaceId) => {
      await tx.insert(coopGroups).values({ spaceId, kind, label: input.label, ...profile, showMemberNames: input.showMemberNames ?? false, roundsFrom });
      // The first rules apply from the start date, or today if that is earlier: they are what the group runs on now.
      await tx.insert(coopRuleVersions).values({ id: newId(), spaceId, version: 1, effectiveFrom: rules.startOn, rules, createdByUserId: actor.userId });
    });
    return { group: { ...created, kind, label: input.label as GroupLabel } };
  }

  /** The person's groups, newest first, with their role. */
  async list(userId: string) {
    const rows = await this.db
      .select({ id: spaces.id, name: spaces.name, status: spaces.status, currency: spaces.currency, role: spaceMembers.role, kind: coopGroups.kind, label: coopGroups.label, createdAt: spaces.createdAt })
      .from(spaceMembers)
      .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
      .innerJoin(coopGroups, eq(coopGroups.spaceId, spaces.id))
      .where(and(eq(spaceMembers.userId, userId), eq(spaceMembers.status, "active"), eq(spaces.kind, "group"), eq(spaces.status, "active")))
      .orderBy(desc(spaces.createdAt));
    return { items: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })) };
  }

  /** The group's profile, the rules that apply today, any change still to come, and every version. */
  async get(space: SpaceContext) {
    this.assertGroup(space);
    const officersReady = await this.members.officersReady(space.spaceId);
    // Rounds that fell due since the group was last opened are made first (ADR-134).
    await this.rounds.catchUp(space.spaceId, space.timeZone);
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const [group] = await tx.select().from(coopGroups).where(eq(coopGroups.spaceId, space.spaceId)).limit(1);
      if (!group) throw spaceNotFound();
      const versions = await this.versions(tx, space.spaceId);
      const today = dayIn(space.timeZone);
      // Today's rules: the latest version already in force; before the start date, the first version.
      const current = versions.find((version) => version.effectiveFrom <= today) ?? versions[versions.length - 1] ?? null;
      const upcoming = versions.filter((version) => version.effectiveFrom > today && version !== current).reverse();
      const counts = await this.members.counts(tx, space.spaceId);
      const rounds = await this.rounds.summaryIn(tx, space.spaceId, space.timeZone);
      return {
        group: {
          id: space.spaceId,
          name: space.name,
          status: space.status,
          currency: space.currency,
          timeZone: space.timeZone,
          kind: group.kind,
          label: group.label,
          description: group.description,
          state: group.state,
          area: group.area,
          contactName: group.contactName,
          contactPhone: group.contactPhone,
          registrationNo: group.registrationNo,
          showMemberNames: group.showMemberNames,
          keepPrivateDetails: group.keepPrivateDetails,
          // A group records money only with an officer who checks it besides the owner (ADR-132).
          officersReady,
          members: counts,
          roundsFrom: group.roundsFrom,
          rounds,
          role: space.role,
          permissions: space.permissions,
          createdAt: group.createdAt.toISOString(),
        },
        today,
        rules: current,
        upcoming,
        versions,
      };
    });
  }

  async update(space: SpaceContext, raw: unknown) {
    this.assertGroup(space);
    const input = groupUpdateSchema.parse(raw ?? {});
    if (input.keepPrivateDetails !== undefined && space.role !== "owner") {
      throw new ApiError("FORBIDDEN", "Only the owner decides whether the group keeps members' next of kin.", 403);
    }
    const name = input.name !== undefined ? plainText(input.name, 120) : undefined;
    if (name === "") invalid([{ field: "name", message: "Give the group a name." }]);
    const profile = this.profile(input);
    await this.spaceDb.run(space.spaceId, async (tx) => {
      if (name !== undefined) await tx.update(spaces).set({ name, updatedAt: new Date() }).where(eq(spaces.id, space.spaceId));
      const changes = Object.fromEntries(Object.entries({ ...profile, showMemberNames: input.showMemberNames, keepPrivateDetails: input.keepPrivateDetails }).filter(([key, value]) => value !== undefined && key in input));
      if (Object.keys(changes).length > 0) await tx.update(coopGroups).set({ ...changes, updatedAt: new Date() }).where(eq(coopGroups.spaceId, space.spaceId));
    });
    await this.spaces.record(space, space.spaceId, "group.updated", "space", space.spaceId, { fields: Object.keys(input) });
    return this.get({ ...space, name: name ?? space.name });
  }

  /**
   * A rule change: a new version from a date. The date is today or later in the group's time zone, and not before the
   * last version's date, so versions stay in order and nothing already applied is rewritten.
   */
  async changeRules(space: SpaceContext, raw: unknown) {
    this.assertGroup(space);
    const input = groupRuleChangeSchema.parse(raw ?? {});
    const today = dayIn(space.timeZone);
    if (input.effectiveFrom < today) invalid([{ field: "effectiveFrom", message: "A rule change starts today or later. Past rounds keep the rules they ran under." }]);
    const saved = await this.spaceDb.run(space.spaceId, async (tx) => {
      // One change at a time: the group's row is held while the next version number is taken.
      const [group] = await tx.select({ kind: coopGroups.kind }).from(coopGroups).where(eq(coopGroups.spaceId, space.spaceId)).for("update").limit(1);
      if (!group) throw spaceNotFound();
      const rules = cleanRules(group.kind, input.rules);
      // Dates before the new rules start would never be used (ADR-134).
      if (rules.frequency === "custom" && !rules.customDates?.some((date) => date >= input.effectiveFrom)) {
        invalid([{ field: "customDates", message: "Add a round date on or after the day the new rules start." }]);
      }
      const [last] = await tx
        .select({ version: coopRuleVersions.version, effectiveFrom: coopRuleVersions.effectiveFrom })
        .from(coopRuleVersions)
        .where(eq(coopRuleVersions.spaceId, space.spaceId))
        .orderBy(desc(coopRuleVersions.version))
        .limit(1);
      if (last && input.effectiveFrom < last.effectiveFrom) {
        invalid([{ field: "effectiveFrom", message: `The last change starts on ${last.effectiveFrom}. Choose that date or later.` }]);
      }
      const version = (last?.version ?? 0) + 1;
      await tx.insert(coopRuleVersions).values({ id: newId(), spaceId: space.spaceId, version, effectiveFrom: input.effectiveFrom, rules, createdByUserId: space.userId });
      return version;
    });
    await this.spaces.record(space, space.spaceId, "group.rules_changed", "space", space.spaceId, { version: saved, effectiveFrom: input.effectiveFrom });
    return this.get(space);
  }

  private async versions(tx: DbExecutor, spaceId: string) {
    const rows = await tx
      .select({ id: coopRuleVersions.id, version: coopRuleVersions.version, effectiveFrom: coopRuleVersions.effectiveFrom, rules: coopRuleVersions.rules, createdAt: coopRuleVersions.createdAt, createdBy: sql<string>`(select display_name from users u where u.id = ${coopRuleVersions.createdByUserId})` })
      .from(coopRuleVersions)
      .where(eq(coopRuleVersions.spaceId, spaceId))
      .orderBy(desc(coopRuleVersions.effectiveFrom), desc(coopRuleVersions.version), asc(coopRuleVersions.createdAt));
    return rows.map((row) => ({ ...row, rules: row.rules as GroupRules, createdAt: row.createdAt.toISOString() }));
  }

  private profile(input: Profile) {
    return {
      description: input.description === undefined ? undefined : text(input.description, 300),
      state: input.state === undefined ? undefined : text(input.state, 60),
      area: input.area === undefined ? undefined : text(input.area, 120),
      contactName: input.contactName === undefined ? undefined : text(input.contactName, 120),
      contactPhone: input.contactPhone === undefined ? undefined : (input.contactPhone?.trim() || null),
      registrationNo: input.registrationNo === undefined ? undefined : text(input.registrationNo, 60),
    };
  }

  private assertGroup(space: SpaceContext) {
    if (space.kind !== "group") throw spaceNotFound();
  }
}
