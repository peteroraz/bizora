import { Inject, Injectable } from "@nestjs/common";
import { type BusinessMessageAudience, businessMessageSchema } from "@bizora/contracts";
import { and, eq, inArray } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { supportAuditFields, type SupportActor } from "../../common/support-actor.js";
import type { AppDatabase } from "../../db/database.js";
import { memberships, organizations } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { NotificationService } from "../notifications/notification.service.js";
import { AdminAuditService } from "./admin-audit.service.js";
import type { AdminStaffMember } from "./admin-session.service.js";

const ROLES_FOR: Record<BusinessMessageAudience, string[] | null> = {
  owners: ["OWNER"],
  owners_and_managers: ["OWNER", "ADMINISTRATOR", "MANAGER"],
  everyone: null,
};

/**
 * Bukzora support sends a business a message in the app (ADR-102): to its owners, owners and managers, or everyone
 * who works there. It shows in their notifications and as a phone alert, from "Bukzora". Only people who can still
 * sign in get it. Both logs keep who sent what, to whom.
 */
@Injectable()
export class AdminMessagesService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AdminAuditService) private readonly adminAudit: AdminAuditService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
  ) {}

  async send(tenantId: string, raw: unknown, admin: AdminStaffMember, actor: Omit<SupportActor, "reason">) {
    const parsed = businessMessageSchema.safeParse(raw ?? {});
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({ field: String(issue.path[0] ?? "text"), message: issue.message }));
      throw new ApiError("VALIDATION_FAILED", issues[0]?.message ?? "Check the message.", 400, issues);
    }
    const { audience, text } = parsed.data;
    const [organization] = await this.db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, tenantId)).limit(1);
    if (!organization) throw new ApiError("NOT_FOUND", "Business was not found.", 404);
    const roles = ROLES_FOR[audience];
    const sentTo = await this.db.transaction(async (tx) => {
      const filters = [eq(memberships.tenantId, tenantId), eq(memberships.status, "ACTIVE")];
      if (roles) filters.push(inArray(memberships.role, roles));
      const recipients = await tx.select({ id: memberships.id }).from(memberships).where(and(...filters));
      if (recipients.length === 0) throw new ApiError("NO_RECIPIENTS", "Nobody in this business would get this message.", 409);
      await this.notifications.notify(tx, tenantId, recipients.map((row) => row.id), { kind: "bizora.message", saleId: null, actorName: "Bukzora", data: { summary: text } });
      await this.audit.record(
        { ...supportAuditFields({ ...actor, reason: text }), tenantId, action: "bizora.message_sent", entityType: "organization", entityId: tenantId, metadata: { staffEmail: actor.staffEmail, audience, recipients: recipients.length, text } },
        tx,
      );
      return recipients.length;
    });
    await this.adminAudit.record({ staffId: admin.staffId, staffEmail: admin.email, action: "business.message_sent", targetType: "business", targetId: tenantId, tenantId, reason: text, metadata: { audience, recipients: sentTo }, ip: actor.ip ?? null });
    return { audience, sentTo };
  }
}
