import { Inject, Injectable } from "@nestjs/common";
import { publicWebOrigin, type AppEnv } from "@bizora/config/env";
import { and, eq, sql } from "drizzle-orm";
import type { AppDatabase } from "../../db/database.js";
import { memberships, planReminders, users } from "../../db/schema.js";
import { APP_ENV, DB, EMAIL } from "../../tokens.js";
import type { EmailPort } from "../email/email.port.js";
import { renderEmail } from "../email/templates.js";
import { NotificationService } from "../notifications/notification.service.js";

/** Days before a plan's last day when the owner is reminded; -1 is the day after it ended. */
export const REMINDER_DAYS = [7, 3, 1, 0, -1] as const;
type Due = { subscription_id: string; tenant_id: string; plan_name: string; ends_on: string; days_left: number };
type Row = Record<string, unknown>;
const rowsOf = <T>(result: unknown) => (Array.isArray(result) ? result : ((result as { rows?: Row[] }).rows ?? [])) as T[];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2027-01-04" → "4 Jan 2027": a whole day, no time zone. */
export function dayText(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return `${day} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

/** "today", "tomorrow", "in 3 days": filled in by the API so the notification needs no plural rules. */
export function whenText(daysLeft: number) {
  return daysLeft <= 0 ? "today" : daysLeft === 1 ? "tomorrow" : `in ${daysLeft} days`;
}

/** What the owner is told, in the app (short) and by email (longer). Amounts never go in notifications (ADR-016). */
export function reminderText(plan: string, endsOn: string, daysLeft: number) {
  const date = dayText(endsOn);
  if (daysLeft < 0) {
    return {
      subject: `Your Bukzora ${plan} plan has ended`,
      title: `Your ${plan} plan ended on ${date}`,
      paragraphs: [
        "Your business is back on the Free plan. Your records, sales and customers are all still there.",
        "Features and numbers that came with your plan are off until it is renewed. To renew, open Settings › Plan and tap Ask Bukzora to upgrade.",
      ],
    };
  }
  const when = whenText(daysLeft);
  return {
    subject: daysLeft === 0 ? `Your Bukzora ${plan} plan ends today` : `Your Bukzora ${plan} plan ends ${when}`,
    title: `Your ${plan} plan ends ${when}, on ${date}`,
    paragraphs: [
      "To keep everything your plan gives you, ask Bukzora to renew it before then: open Settings › Plan and tap Ask Bukzora to upgrade.",
      "If it ends, your business goes back to the Free plan. Your records stay safe.",
    ],
  };
}

/**
 * Reminders before a plan ends, and a notice once it has (ADR-089). Run once a day by Cloud Scheduler; Cloud Run
 * gives no CPU between requests, so there is no timer in the API. Each reminder is claimed in `plan_reminders`
 * before it is sent, so a second run on the same day (a retry) sends nothing twice. A missed day is not caught up:
 * the next reminder in the list follows.
 */
@Injectable()
export class PlanReminderService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(EMAIL) private readonly email: EmailPort,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  async due(): Promise<Due[]> {
    // Today is the business's own day (its time zone), as for the plan in force (ADR-087). A plan followed by another
    // one (renewed) gets no reminder. Ended early by Bukzora: no reminder either (staff told the owner).
    return rowsOf<Due>(
      await this.db.execute(sql`
        WITH day AS (
          SELECT o.id AS tenant_id,
                 (now() AT TIME ZONE coalesce((SELECT b.timezone FROM businesses b WHERE b.tenant_id = o.id ORDER BY b.created_at LIMIT 1), 'UTC'))::date AS today
          FROM organizations o
        ),
        running AS (
          SELECT s.id, s.tenant_id, s.plan_name, s.ends_on, (s.ends_on - d.today) AS days_left
          FROM subscriptions s
          JOIN day d ON d.tenant_id = s.tenant_id
          WHERE s.ended_early_at IS NULL AND s.starts_on <= d.today AND s.ends_on >= d.today - 1
        )
        SELECT r.id AS subscription_id, r.tenant_id, r.plan_name, to_char(r.ends_on, 'YYYY-MM-DD') AS ends_on, r.days_left::int AS days_left
        FROM running r
        WHERE r.days_left IN (7, 3, 1, 0, -1)
          AND NOT EXISTS (
            SELECT 1 FROM subscriptions n
            WHERE n.tenant_id = r.tenant_id AND n.id <> r.id AND n.ended_early_at IS NULL AND n.ends_on > r.ends_on
          )
          AND NOT EXISTS (SELECT 1 FROM plan_reminders p WHERE p.subscription_id = r.id AND p.days_before = r.days_left)
        ORDER BY r.tenant_id`),
    );
  }

  async run() {
    const due = await this.due();
    let sent = 0;
    for (const item of due) {
      const kind = item.days_left < 0 ? "plan.ended" : "plan.ending";
      const claimed = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(planReminders)
          .values({ subscriptionId: item.subscription_id, daysBefore: item.days_left, tenantId: item.tenant_id })
          .onConflictDoNothing()
          .returning({ id: planReminders.subscriptionId });
        if (!row) return false;
        const owners = await tx
          .select({ id: memberships.id })
          .from(memberships)
          .where(and(eq(memberships.tenantId, item.tenant_id), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE")));
        await this.notifications.notify(tx, item.tenant_id, owners.map((owner) => owner.id), {
          kind,
          saleId: null,
          actorName: "Bukzora",
          data: { plan: item.plan_name, endsOn: dayText(item.ends_on), days: String(Math.max(item.days_left, 0)), when: whenText(item.days_left) },
        });
        return true;
      });
      if (!claimed) continue;
      sent += 1;
      await this.emailOwners(item);
    }
    return { due: due.length, sent };
  }

  /** Email never holds up the run: the owner is told in the app and on their phone as well. */
  private async emailOwners(item: Due) {
    try {
      const owners = await this.db
        .select({ email: users.email })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.tenantId, item.tenant_id), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE")));
      const text = reminderText(item.plan_name, item.ends_on, item.days_left);
      const rendered = renderEmail({ title: text.title, paragraphs: text.paragraphs, actionLabel: "Open Settings › Plan", actionUrl: `${publicWebOrigin(this.env)}/app/settings?tab=plan` });
      for (const owner of owners) if (owner.email) await this.email.send({ to: owner.email, subject: text.subject, kind: "plan_reminder", ...rendered });
    } catch {
      // Told in the app already.
    }
  }
}
