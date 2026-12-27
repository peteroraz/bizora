import { Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { AccountNotificationsController } from "./account-notifications.controller.js";
import { AccountNotificationsService } from "./account-notifications.service.js";
import { AccountPushInterceptor } from "./account-push.interceptor.js";
import { IdentityModule } from "../identity/identity.module.js";
import { PilotFeedbackController } from "../pilot-feedback/pilot-feedback.controller.js";
import { PilotFeedbackService } from "../pilot-feedback/pilot-feedback.service.js";
import { PersonSupportController } from "../support/person-support.controller.js";
import { SupportService } from "../support/support.service.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { SpaceDb } from "./space-db.js";
import { SpaceEntitlementsService } from "./space-entitlements.service.js";
import { SpaceGuard } from "./space.guard.js";
import { SpacesController } from "./spaces.controller.js";
import { SpacesService } from "./spaces.service.js";

/** Books and groups: spaces, their members and invites (ADR-107). Separate from every business module. */
@Module({
  imports: [IdentityModule, TenantModule, NotificationsModule],
  controllers: [SpacesController, AccountNotificationsController, PilotFeedbackController, PersonSupportController],
  providers: [SpaceDb, SpaceGuard, SpacesService, SpaceEntitlementsService, AccountNotificationsService, PilotFeedbackService, SupportService, { provide: APP_INTERCEPTOR, useClass: AccountPushInterceptor }],
  exports: [SpaceDb, SpaceGuard, SpacesService, SpaceEntitlementsService, AccountNotificationsService],
})
export class SpacesModule {}
