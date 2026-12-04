import { Module } from "@nestjs/common";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { PlanReminderController } from "./plan-reminder.controller.js";
import { PlanReminderService } from "./plan-reminder.service.js";

/** Daily reminders before a plan ends (ADR-089). */
@Module({ imports: [NotificationsModule], controllers: [PlanReminderController], providers: [PlanReminderService] })
export class PlanRemindersModule {}
