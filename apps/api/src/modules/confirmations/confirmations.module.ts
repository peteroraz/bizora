import { Module } from "@nestjs/common";
import { EvidenceModule } from "../evidence/evidence.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { SpacesModule } from "../spaces/spaces.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { PublicConfirmationsController, SpaceConfirmationsController } from "./confirmations.controller.js";
import { ConfirmationsService } from "./confirmations.service.js";

/** Confirmation links for books and groups (ADR-111). */
@Module({
  imports: [IdentityModule, TenantModule, SpacesModule, EvidenceModule],
  controllers: [SpaceConfirmationsController, PublicConfirmationsController],
  providers: [ConfirmationsService],
  exports: [ConfirmationsService],
})
export class ConfirmationsModule {}
