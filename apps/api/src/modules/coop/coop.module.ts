import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { SpacesModule } from "../spaces/spaces.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { GroupController, GroupsController } from "./groups.controller.js";
import { GroupsService } from "./groups.service.js";
import { CoopMembersController } from "./members.controller.js";
import { CoopMembersService } from "./members.service.js";
import { CoopLedgerService } from "./ledger.service.js";
import { CoopRoundsController, CoopRoundsJobController } from "./rounds.controller.js";
import { CoopRoundsService } from "./rounds.service.js";

/** Bukzora Cooperatives (ADR-131). CO1: groups and their rules; CO2: members and officers; CO3: rounds (ADR-134); CO4: the group ledger (ADR-135). */
@Module({
  imports: [IdentityModule, TenantModule, SpacesModule],
  controllers: [GroupsController, GroupController, CoopMembersController, CoopRoundsController, CoopRoundsJobController],
  providers: [GroupsService, CoopMembersService, CoopRoundsService, CoopLedgerService],
  exports: [CoopMembersService, CoopRoundsService, CoopLedgerService],
})
export class CoopModule {}
