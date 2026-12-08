import { Module } from "@nestjs/common";
import { TenantModule } from "../tenant/tenant.module.js";
import { ZoraController } from "./zora.controller.js";
import { ZoraService } from "./zora.service.js";

@Module({ imports: [TenantModule], controllers: [ZoraController], providers: [ZoraService], exports: [ZoraService] })
export class ZoraModule {}
