import { Module } from "@nestjs/common";
import { TenantModule } from "../tenant/tenant.module.js";
import { SupportController } from "./support.controller.js";
import { SupportService } from "./support.service.js";

@Module({ imports: [TenantModule], controllers: [SupportController], providers: [SupportService] })
export class SupportModule {}
