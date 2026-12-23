import { Module } from "@nestjs/common";
import { EntitlementsModule } from "../entitlements/entitlements.module.js";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { SpacesModule } from "../spaces/spaces.module.js";
import { AiCreditsService } from "./ai-credits.service.js";

/** AI credits for businesses and My Books (ADR-120). */
@Module({
  imports: [NotificationsModule, SpacesModule, EntitlementsModule],
  providers: [AiCreditsService],
  exports: [AiCreditsService],
})
export class CreditsModule {}
