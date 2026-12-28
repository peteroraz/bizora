import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { SpacesModule } from "../spaces/spaces.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { GroupController, GroupsController } from "./groups.controller.js";
import { GroupsService } from "./groups.service.js";
import { CoopMembersController } from "./members.controller.js";
import { CoopMembersService } from "./members.service.js";

/** Bukzora Cooperatives (ADR-131). CO1: groups and their rules. */
@Module({
  imports: [IdentityModule, TenantModule, SpacesModule],
  controllers: [GroupsController, GroupController, CoopMembersController],
  providers: [GroupsService, CoopMembersService],
  exports: [CoopMembersService],
})
export class CoopModule {}
