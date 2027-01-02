import { Module } from "@nestjs/common";
import { CreditsModule } from "../credits/credits.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { SpacesModule } from "../spaces/spaces.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import type { AppEnv } from "@bizora/config/env";
import { APP_ENV } from "../../tokens.js";
import { BookEntriesService } from "./book-entries.service.js";
import { BookVoiceService } from "./book-voice.service.js";
import { BookCollectionsController } from "./book-collections.controller.js";
import { BookCollectionsService } from "./book-collections.service.js";
import { BookFilesService } from "./book-files.service.js";
import { FakeRecordsFileReader, RECORDS_FILE_READER, VertexRecordsFileReader } from "./records-file-reader.js";
import { BookConfirmationsService } from "./book-confirmations.service.js";
import { ConfirmationsModule } from "../confirmations/confirmations.module.js";
import { FakeVoiceRecordReader, VertexVoiceRecordReader, VOICE_RECORD_READER } from "./voice-record-reader.js";
import { BookController, BookEntriesController, BooksController } from "./books.controller.js";
import { BooksService } from "./books.service.js";
import { BookReportsController } from "./book-reports.controller.js";
import { BookReportsService } from "./book-reports.service.js";
import { EvidenceModule } from "../evidence/evidence.module.js";

/** Bukzora My Books (ADR-113). Never touches business tables. */
@Module({
  imports: [IdentityModule, TenantModule, SpacesModule, ConfirmationsModule, CreditsModule, EvidenceModule],
  controllers: [BooksController, BookController, BookEntriesController, BookReportsController, BookCollectionsController],
  providers: [
    BookCollectionsService,
    BooksService,
    BookEntriesService,
    BookVoiceService,
    BookFilesService,
    BookConfirmationsService,
    BookReportsService,
    {
      provide: VOICE_RECORD_READER,
      inject: [APP_ENV],
      // The same model and switch as receipt reading (ADR-109).
      useFactory: (env: AppEnv) => {
        if (env.AI_PROVIDER === "fake") return new FakeVoiceRecordReader();
        if (env.AI_PROVIDER === "vertex" && env.VERTEX_PROJECT) {
          return new VertexVoiceRecordReader({ project: env.VERTEX_PROJECT, location: env.VERTEX_LOCATION ?? "global", model: env.VERTEX_MODEL ?? "gemini-3.1-flash-lite", thinking: env.VERTEX_THINKING });
        }
        return null;
      },
    },
    {
      provide: RECORDS_FILE_READER,
      inject: [APP_ENV],
      // ADR-140: voice notes, Word, Excel and CSV files, with the same model and switch as receipt reading.
      useFactory: (env: AppEnv) => {
        if (env.AI_PROVIDER === "fake") return new FakeRecordsFileReader();
        if (env.AI_PROVIDER === "vertex" && env.VERTEX_PROJECT) {
          return new VertexRecordsFileReader({ project: env.VERTEX_PROJECT, location: env.VERTEX_LOCATION ?? "global", model: env.VERTEX_MODEL ?? "gemini-3.1-flash-lite", thinking: env.VERTEX_THINKING });
        }
        return null;
      },
    },
  ],
  exports: [BooksService, BookEntriesService],
})
export class MyBooksModule {}
