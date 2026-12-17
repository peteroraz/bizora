import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import { SpacesModule } from "../spaces/spaces.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { BookController, BooksController } from "./books.controller.js";
import { BooksService } from "./books.service.js";

/** Bukzora My Books (ADR-113). Never touches business tables. */
@Module({
  imports: [IdentityModule, TenantModule, SpacesModule],
  controllers: [BooksController, BookController],
  providers: [BooksService],
  exports: [BooksService],
})
export class MyBooksModule {}
