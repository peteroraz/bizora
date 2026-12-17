import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { SpacesModule } from "../spaces/spaces.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { BookEntriesService } from "./book-entries.service.js";
import { BookController, BookEntriesController, BooksController } from "./books.controller.js";
import { BooksService } from "./books.service.js";

/** Bukzora My Books (ADR-113). Never touches business tables. */
@Module({
  imports: [IdentityModule, TenantModule, SpacesModule],
  controllers: [BooksController, BookController, BookEntriesController],
  providers: [BooksService, BookEntriesService],
  exports: [BooksService, BookEntriesService],
})
export class MyBooksModule {}
