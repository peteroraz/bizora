import { Inject, Injectable } from "@nestjs/common";
import { ADMIN_ABILITIES, businessNoteSchema, businessTagSchema, caseListSchema, caseNoteSchema, caseOpenSchema, caseUpdateSchema } from "@bizora/contracts";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase } from "../../db/database.js";
import { adminStaff, branches, businessTags, memberships, organizations, supportCases, supportNotes, supportReports, users } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { NotificationService } from "../notifications/notification.service.js";
import { AccountNotificationsService } from "../spaces/account-notifications.service.js";
import { AdminAuditService } from "./admin-audit.service.js";
import type { AdminStaffMember } from "./admin-session.service.js";

type Actor = { staffId: string; staffEmail: string; ip: string | null };

const reference = (number: number) => `C-${number}`;
/** Roles that can work on cases; the only people a case can be given to. */
const CASE_ROLES = ADMIN_ABILITIES["cases.act"] as readonly string[];

/**
 * The support inbox in the Admin portal (ADR-085): cases from traders' reports or opened by staff, notes, replies
 * to the trader, and tags on businesses. Every change is in the Staff log; replies also reach the trader.
 *
 * A case from My Books (ADR-130) belongs to a person, with no business: it shows their name instead, and a reply
 * reaches them as a My Books notification.
 */
@Injectable()
export class AdminCasesService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AdminAuditService) private readonly audit: AdminAuditService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(AccountNotificationsService) private readonly accountNotifications: AccountNotificationsService,
  ) {}

  async list(raw: unknown, admin: AdminStaffMember) {
    return this.rows(caseListSchema.parse(raw ?? {}), admin.staffId);
  }

  private async rows(filter: { status: string; mine: boolean; businessId?: string }, staffId: string) {
    const conditions = [
      filter.status === "all" ? undefined : eq(supportCases.status, filter.status as "open" | "waiting" | "solved"),
      filter.mine ? eq(supportCases.ownerStaffId, staffId) : undefined,
      filter.businessId ? eq(supportCases.tenantId, filter.businessId) : undefined,
    ].filter((condition) => condition !== undefined);
    const rows = await this.db
      .select({
        id: supportCases.id,
        number: supportCases.number,
        title: supportCases.title,
        status: supportCases.status,
        source: supportCases.source,
        businessId: supportCases.tenantId,
        business: organizations.name,
        personId: supportCases.userId,
        person: users.displayName,
        owner: adminStaff.name,
        updatedAt: supportCases.updatedAt,
        createdAt: supportCases.createdAt,
        reports: sql<number>`(select count(*)::int from support_reports r where r.case_id = ${supportCases.id})`,
        screenshot: sql<boolean>`exists(select 1 from support_reports r where r.case_id = ${supportCases.id} and r.screenshot is not null)`,
      })
      .from(supportCases)
      .leftJoin(organizations, eq(organizations.id, supportCases.tenantId))
      .leftJoin(users, eq(users.id, supportCases.userId))
      .leftJoin(adminStaff, eq(adminStaff.id, supportCases.ownerStaffId))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(supportCases.updatedAt))
      .limit(200);
    const [counts] = await this.db
      .select({
        open: sql<number>`count(*) filter (where ${supportCases.status} = 'open')::int`,
        waiting: sql<number>`count(*) filter (where ${supportCases.status} = 'waiting')::int`,
        unassigned: sql<number>`count(*) filter (where ${supportCases.status} <> 'solved' and ${supportCases.ownerStaffId} is null)::int`,
      })
      .from(supportCases);
    return {
      counts: counts ?? { open: 0, waiting: 0, unassigned: 0 },
      items: rows.map((row) => ({ ...row, reference: reference(row.number), number: undefined, updatedAt: row.updatedAt.toISOString(), createdAt: row.createdAt.toISOString() })),
    };
  }

  async get(id: string) {
    const [found] = await this.db
      .select({ case: supportCases, business: organizations.name, person: users.displayName, owner: adminStaff.name })
      .from(supportCases)
      .leftJoin(organizations, eq(organizations.id, supportCases.tenantId))
      .leftJoin(users, eq(users.id, supportCases.userId))
      .leftJoin(adminStaff, eq(adminStaff.id, supportCases.ownerStaffId))
      .where(eq(supportCases.id, id))
      .limit(1);
    if (!found) throw new ApiError("NOT_FOUND", "Case not found.", 404);
    const item = found.case;
    const [reports, notes, assignable] = await Promise.all([
      this.db
        .select({
          id: supportReports.id,
          kind: supportReports.kind,
          message: supportReports.message,
          page: supportReports.page,
          appVersion: supportReports.appVersion,
          userAgent: supportReports.userAgent,
          online: supportReports.online,
          waitingOffline: supportReports.waitingOffline,
          supportCode: supportReports.supportCode,
          screenshotBytes: supportReports.screenshotBytes,
          sentAt: supportReports.createdAt,
          person: users.displayName,
          email: users.email,
          role: memberships.role,
          shop: branches.name,
        })
        .from(supportReports)
        .innerJoin(users, eq(users.id, supportReports.userId))
        .leftJoin(memberships, and(eq(memberships.tenantId, supportReports.tenantId), eq(memberships.id, supportReports.membershipId)))
        .leftJoin(branches, and(eq(branches.tenantId, supportReports.tenantId), eq(branches.id, supportReports.branchId)))
        .where(eq(supportReports.caseId, item.id))
        .orderBy(asc(supportReports.createdAt)),
      this.db
        .select({ id: supportNotes.id, body: supportNotes.body, toTrader: supportNotes.toTrader, at: supportNotes.createdAt, author: adminStaff.name })
        .from(supportNotes)
        .innerJoin(adminStaff, eq(adminStaff.id, supportNotes.authorStaffId))
        .where(eq(supportNotes.caseId, item.id))
        .orderBy(asc(supportNotes.createdAt)),
      this.assignable(),
    ]);
    return {
      case: {
        id: item.id,
        reference: reference(item.number),
        title: item.title,
        status: item.status,
        source: item.source,
        businessId: item.tenantId,
        business: found.business,
        person: item.userId ? { id: item.userId, name: found.person ?? "" } : null,
        owner: item.ownerStaffId ? { id: item.ownerStaffId, name: found.owner } : null,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
        solvedAt: item.solvedAt?.toISOString() ?? null,
      },
      reports: reports.map(({ screenshotBytes, sentAt, ...report }) => ({ ...report, hasScreenshot: screenshotBytes !== null, sentAt: sentAt.toISOString() })),
      notes: notes.map((note) => ({ ...note, at: note.at.toISOString() })),
      assignable,
    };
  }

  /** Staff who can work on cases: the people a case can be given to. */
  private async assignable() {
    const staff = await this.db
      .select({ id: adminStaff.id, name: adminStaff.name, roles: adminStaff.roles })
      .from(adminStaff)
      .where(eq(adminStaff.status, "active"))
      .orderBy(asc(adminStaff.name));
    return staff.filter((member) => member.roles.some((role) => CASE_ROLES.includes(role))).map(({ id, name }) => ({ id, name }));
  }

  async open(raw: unknown, actor: Actor) {
    const input = caseOpenSchema.parse(raw ?? {});
    const [business] = await this.db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, input.businessId)).limit(1);
    if (!business) throw new ApiError("NOT_FOUND", "Business not found.", 404);
    const id = newId();
    await this.db.transaction(async (tx) => {
      await tx.insert(supportCases).values({ id, tenantId: business.id, title: input.title, source: "staff", openedByStaffId: actor.staffId, ownerStaffId: actor.staffId });
      if (input.note) await tx.insert(supportNotes).values({ id: newId(), tenantId: business.id, caseId: id, authorStaffId: actor.staffId, body: input.note });
    });
    await this.log(actor, "case.opened", id, business.id, { title: input.title });
    return this.get(id);
  }

  async update(id: string, raw: unknown, actor: Actor) {
    const input = caseUpdateSchema.parse(raw ?? {});
    const current = await this.require(id);
    if (input.ownerStaffId) {
      const allowed = await this.assignable();
      if (!allowed.some((member) => member.id === input.ownerStaffId)) throw new ApiError("VALIDATION_FAILED", "That person cannot work on cases.", 400, [{ field: "ownerStaffId", message: "Not a case worker." }]);
    }
    const status = input.status ?? current.status;
    await this.db
      .update(supportCases)
      .set({
        status,
        ownerStaffId: input.ownerStaffId === undefined ? current.ownerStaffId : input.ownerStaffId,
        solvedAt: status === "solved" ? (current.solvedAt ?? new Date()) : null,
        updatedAt: new Date(),
      })
      .where(eq(supportCases.id, id));
    await this.log(actor, "case.updated", id, current.tenantId, { from: { status: current.status, owner: current.ownerStaffId }, to: { status, owner: input.ownerStaffId === undefined ? current.ownerStaffId : input.ownerStaffId } });
    return this.get(id);
  }

  /** A note for staff, or a reply that also reaches whoever reported the case, as a notification. */
  async note(id: string, raw: unknown, actor: Actor) {
    const input = caseNoteSchema.parse(raw ?? {});
    const current = await this.require(id);
    await this.db.transaction(async (tx) => {
      await tx.insert(supportNotes).values({ id: newId(), tenantId: current.tenantId, caseId: id, authorStaffId: actor.staffId, body: input.body, toTrader: input.toTrader });
      await tx.update(supportCases).set({ updatedAt: new Date() }).where(eq(supportCases.id, id));
      if (!input.toTrader) return;
      if (current.userId) {
        // A person's case from My Books: the reply reaches them there (ADR-130).
        await this.accountNotifications.notify(tx, {
          userIds: [current.userId],
          spaceId: null,
          kind: "support.reply",
          actorName: "Bukzora support",
          data: { number: reference(current.number), summary: input.body.slice(0, 300) },
        });
        return;
      }
      const reporters = await tx
        .select({ membershipId: supportReports.membershipId })
        .from(supportReports)
        .innerJoin(memberships, and(eq(memberships.tenantId, supportReports.tenantId), eq(memberships.id, supportReports.membershipId)))
        .where(and(eq(supportReports.caseId, id), eq(memberships.status, "ACTIVE")));
      if (reporters.length === 0) throw new ApiError("NO_REPORTER", "Nobody reported this case from the app, so a reply has no one to reach. Keep it as a note, or contact the business directly.", 409);
      await this.notifications.notify(
        tx,
        current.tenantId!,
        reporters.map((row) => row.membershipId),
        { kind: "support.reply", saleId: null, actorName: "Bukzora support", data: { number: reference(current.number), summary: input.body.slice(0, 300) } },
      );
    });
    await this.log(actor, input.toTrader ? "case.replied" : "case.noted", id, current.tenantId, {});
    return this.get(id);
  }

  /** A report's picture. Each look is in the Staff log: it may show the business's own records. */
  async screenshot(caseId: string, reportId: string, actor: Actor) {
    const [row] = await this.db
      .select({ data: supportReports.screenshot, type: supportReports.screenshotType, tenantId: supportReports.tenantId })
      .from(supportReports)
      .where(and(eq(supportReports.id, reportId), eq(supportReports.caseId, caseId)))
      .limit(1);
    if (!row?.data || !row.type) throw new ApiError("NOT_FOUND", "No picture with this report.", 404);
    await this.log(actor, "case.screenshot_viewed", caseId, row.tenantId, { reportId });
    return { data: Buffer.from(row.data), type: row.type };
  }

  /** Support's own view of a business: tags, notes and cases. */
  async business(businessId: string) {
    const [tags, notes, cases] = await Promise.all([
      this.db.select({ tag: businessTags.tag, addedAt: businessTags.addedAt }).from(businessTags).where(eq(businessTags.tenantId, businessId)).orderBy(asc(businessTags.tag)),
      this.db
        .select({ id: supportNotes.id, body: supportNotes.body, at: supportNotes.createdAt, author: adminStaff.name })
        .from(supportNotes)
        .innerJoin(adminStaff, eq(adminStaff.id, supportNotes.authorStaffId))
        .where(and(eq(supportNotes.tenantId, businessId), isNull(supportNotes.caseId)))
        .orderBy(desc(supportNotes.createdAt))
        .limit(50),
      this.rows({ status: "all", mine: false, businessId }, ""),
    ]);
    return {
      tags: tags.map((row) => row.tag),
      notes: notes.map((note) => ({ ...note, at: note.at.toISOString() })),
      cases: cases.items.slice(0, 20),
    };
  }

  async businessNote(businessId: string, raw: unknown, actor: Actor) {
    const input = businessNoteSchema.parse(raw ?? {});
    await this.requireBusiness(businessId);
    await this.db.insert(supportNotes).values({ id: newId(), tenantId: businessId, authorStaffId: actor.staffId, body: input.body });
    await this.log(actor, "business.noted", null, businessId, {});
    return this.business(businessId);
  }

  async tag(businessId: string, raw: unknown, actor: Actor) {
    const input = businessTagSchema.parse(raw ?? {});
    await this.requireBusiness(businessId);
    const [{ n } = { n: 0 }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(businessTags).where(eq(businessTags.tenantId, businessId));
    if (n >= 20) throw new ApiError("TOO_MANY_TAGS", "A business can have up to 20 tags. Remove one first.", 409);
    await this.db.insert(businessTags).values({ tenantId: businessId, tag: input.tag, addedBy: actor.staffId }).onConflictDoNothing();
    await this.log(actor, "business.tagged", null, businessId, { tag: input.tag });
    return this.business(businessId);
  }

  async untag(businessId: string, tag: string, actor: Actor) {
    const removed = await this.db.delete(businessTags).where(and(eq(businessTags.tenantId, businessId), eq(businessTags.tag, tag.toLowerCase()))).returning({ tag: businessTags.tag });
    if (removed.length > 0) await this.log(actor, "business.untagged", null, businessId, { tag: tag.toLowerCase() });
    return this.business(businessId);
  }

  /** Every tag in use, with how many businesses carry it. */
  async tags() {
    const rows = await this.db.select({ tag: businessTags.tag, businesses: sql<number>`count(*)::int` }).from(businessTags).groupBy(businessTags.tag).orderBy(asc(businessTags.tag));
    return { tags: rows };
  }

  /** Businesses with a tag, for the Find page. */
  async tagged(tag: string) {
    const rows = await this.db
      .select({ id: organizations.id, name: organizations.name })
      .from(businessTags)
      .innerJoin(organizations, eq(organizations.id, businessTags.tenantId))
      .where(eq(businessTags.tag, tag.toLowerCase()))
      .orderBy(asc(organizations.name))
      .limit(200);
    return { items: rows };
  }

  private async require(id: string) {
    const [row] = await this.db.select().from(supportCases).where(eq(supportCases.id, id)).limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "Case not found.", 404);
    return row;
  }

  private async requireBusiness(id: string) {
    const [row] = await this.db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, id)).limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "Business not found.", 404);
  }

  private async log(actor: Actor, action: string, caseId: string | null, tenantId: string | null, metadata: Record<string, unknown>) {
    await this.audit.record({ staffId: actor.staffId, staffEmail: actor.staffEmail, action, targetType: caseId ? "support_case" : "organization", targetId: caseId ?? tenantId ?? "", tenantId, metadata, ip: actor.ip });
  }
}

