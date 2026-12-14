import { Inject, Injectable, Logger } from "@nestjs/common";
import { ADMIN_ABILITIES, type AdminAbility } from "@bizora/contracts";
import type { AppEnv } from "@bizora/config/env";
import { and, arrayOverlaps, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { newId } from "../../common/ids.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { adminNotifications, adminStaff } from "../../db/schema.js";
import { APP_ENV, DB, EMAIL } from "../../tokens.js";
import type { EmailPort } from "../email/email.port.js";
import { renderEmail } from "../email/templates.js";

export type StaffAlert = { kind: string; title: string; lines: string[]; link: string; actionLabel: string };

/**
 * What Bukzora staff are told (ADR-097): a notification in the Admin portal, and an email, to every active staff
 * member who can act on it. The notification carries the whole story, so staff can act from it; tapping it opens
 * the page. Email never blocks the step that caused it.
 */
@Injectable()
export class StaffInboxService {
  private readonly logger = new Logger(StaffInboxService.name);

  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(EMAIL) private readonly mailer: EmailPort,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  /** Tells every active staff member with the ability. Written in the caller's transaction when one is given. */
  async tell(ability: AdminAbility, alert: StaffAlert, tx: DbExecutor = this.db) {
    const roles = ADMIN_ABILITIES[ability] as readonly string[];
    const staff = await tx
      .select({ id: adminStaff.id, email: adminStaff.email })
      .from(adminStaff)
      .where(and(eq(adminStaff.status, "active"), arrayOverlaps(adminStaff.roles, [...roles])));
    if (staff.length === 0) return [];
    const body = alert.lines.join("\n").slice(0, 1000);
    await tx.insert(adminNotifications).values(staff.map((member) => ({ id: newId(), staffId: member.id, kind: alert.kind, title: alert.title.slice(0, 200), body, link: alert.link })));
    return staff;
  }

  /** Emails the staff told, after the step is saved. */
  async emailStaff(staff: { email: string }[], alert: StaffAlert) {
    const origin = this.env.ADMIN_WEB_ORIGIN?.replace(/\/$/, "");
    const rendered = renderEmail({ title: alert.title, paragraphs: alert.lines, ...(origin ? { actionLabel: alert.actionLabel, actionUrl: `${origin}${alert.link}` } : {}) });
    for (const member of staff) {
      try {
        await this.mailer.send({ to: member.email, subject: alert.title, kind: "staff_alert", ...rendered });
      } catch (error) {
        this.logger.warn(`Staff alert email failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  async mine(staffId: string) {
    const items = await this.db.select().from(adminNotifications).where(eq(adminNotifications.staffId, staffId)).orderBy(desc(adminNotifications.createdAt)).limit(50);
    const [unread] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(adminNotifications)
      .where(and(eq(adminNotifications.staffId, staffId), isNull(adminNotifications.readAt)));
    return {
      unread: unread?.n ?? 0,
      items: items.map((row) => ({ id: row.id, kind: row.kind, title: row.title, body: row.body, link: row.link, read: row.readAt !== null, at: row.createdAt.toISOString() })),
    };
  }

  /** Marks some, or all, of a staff member's own notifications read. */
  async read(staffId: string, ids: string[] | null) {
    await this.db
      .update(adminNotifications)
      .set({ readAt: new Date() })
      .where(and(eq(adminNotifications.staffId, staffId), isNull(adminNotifications.readAt), ...(ids ? [inArray(adminNotifications.id, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"])] : [])));
    return this.mine(staffId);
  }
}
