import { Module } from "@nestjs/common";
import { CreditsModule } from "../credits/credits.module.js";
import type { AppEnv } from "@bizora/config/env";
import { APP_ENV } from "../../tokens.js";
import { IdentityModule } from "../identity/identity.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { SpacesModule } from "../spaces/spaces.module.js";
import { EvidenceController } from "./evidence.controller.js";
import { EvidenceService } from "./evidence.service.js";
import { EVIDENCE_STORE, GcsEvidenceStore, MemoryEvidenceStore } from "./evidence-store.js";
import { FakeReceiptReader, RECEIPT_READER, VertexReceiptReader } from "./receipt-reader.js";

/** Evidence files and receipt reading for books and groups (ADR-109). */
@Module({
  imports: [IdentityModule, TenantModule, SpacesModule, CreditsModule],
  controllers: [EvidenceController],
  exports: [EvidenceService],
  providers: [
    EvidenceService,
    {
      provide: EVIDENCE_STORE,
      inject: [APP_ENV],
      // The private bucket when set. Without one, files stay in memory outside production; in production, uploads are refused.
      useFactory: (env: AppEnv) => (env.EVIDENCE_BUCKET ? new GcsEvidenceStore(env.EVIDENCE_BUCKET) : env.NODE_ENV === "production" ? null : new MemoryEvidenceStore()),
    },
    {
      provide: RECEIPT_READER,
      inject: [APP_ENV],
      useFactory: (env: AppEnv) => {
        if (env.AI_PROVIDER === "fake") return new FakeReceiptReader();
        if (env.AI_PROVIDER === "vertex" && env.VERTEX_PROJECT) {
          return new VertexReceiptReader({ project: env.VERTEX_PROJECT, location: env.VERTEX_LOCATION ?? "global", model: env.VERTEX_MODEL ?? "gemini-3.1-flash-lite", thinking: env.VERTEX_THINKING });
        }
        return null;
      },
    },
  ],
})
export class EvidenceModule {}
