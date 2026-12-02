import { Controller, Get, Header, Inject, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { success } from "@bizora/contracts";
import type { AppDatabase } from "../../db/database.js";
import { DB } from "../../tokens.js";

@Controller()
export class HealthController {
  constructor(@Inject(DB) private readonly db: AppDatabase) {}

  @Get("health")
  liveness() {
    return success(
      {
        status: "ok",
        service: "bizora-api",
      },
      "health",
    );
  }

  /**
   * ADR-082: the address the API sees for the caller, and whether the call came through the web app. Shows people
   * only their own address, so it is safe to leave on; it is how staging is checked (deployment runbook).
   */
  @Get("api/v1/meta/address")
  @Header("Cache-Control", "no-store")
  address(@Req() request: { ip?: string; throughWeb?: boolean }) {
    return success({ address: request.ip ?? null, throughWeb: request.throughWeb === true }, "address");
  }

  @Get("ready")
  async readiness() {
    await this.db.execute(sql`SELECT 1`);
    return success(
      {
        status: "ready",
        database: "ok",
      },
      "ready",
    );
  }
}
