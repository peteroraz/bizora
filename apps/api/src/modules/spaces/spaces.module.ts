import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { SpaceDb } from "./space-db.js";
import { SpaceEntitlementsService } from "./space-entitlements.service.js";
import { SpaceGuard } from "./space.guard.js";
import { SpacesController } from "./spaces.controller.js";
import { SpacesService } from "./spaces.service.js";

/** Books and groups: spaces, their members and invites (ADR-107). Separate from every business module. */
@Module({
  imports: [IdentityModule, TenantModule],
  controllers: [SpacesController],
  providers: [SpaceDb, SpaceGuard, SpacesService, SpaceEntitlementsService],
  exports: [SpaceDb, SpaceGuard, SpacesService, SpaceEntitlementsService],
})
export class SpacesModule {}
