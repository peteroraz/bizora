import { Module } from "@nestjs/common";
import { StaffInboxService } from "./staff-inbox.service.js";

@Module({ providers: [StaffInboxService], exports: [StaffInboxService] })
export class StaffInboxModule {}
