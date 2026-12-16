import { Inject, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { DB } from "../../tokens.js";

/** The database role that works inside one space. It does not own the tables, so row-level security applies to it. */
export const SPACE_ROLE = "bukzora_spaces";

/**
 * Runs work inside one space (ADR-107). The transaction switches to the space role and names the space, so the
 * database itself refuses rows of any other space, on top of the space guard and the services' own filters.
 * Everything a space module reads or writes about a space goes through here.
 */
@Injectable()
export class SpaceDb {
  constructor(@Inject(DB) private readonly db: AppDatabase) {}

  run<T>(spaceId: string, work: (tx: DbExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL ROLE ${SPACE_ROLE}`));
      await tx.execute(sql`SELECT set_config('app.space_id', ${spaceId}, true)`);
      return work(tx as unknown as DbExecutor);
    });
  }
}
