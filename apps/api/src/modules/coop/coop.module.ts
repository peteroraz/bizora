import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { SpacesModule } from "../spaces/spaces.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { GroupController, GroupsController } from "./groups.controller.js";
import { GroupsService } from "./groups.service.js";

/** Bukzora Cooperatives (ADR-131). CO1: groups and their rules. */
@Module({
  imports: [IdentityModule, TenantModule, SpacesModule],
  controllers: [GroupsController, GroupController],
  providers: [GroupsService],
})
export class CoopModule {}
