import { socketDirFromEnv } from "@bizora/config/env";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { schema, type DatabaseSchema } from "./schema.js";

export type AppDatabase = PostgresJsDatabase<DatabaseSchema> | ReturnType<typeof drizzle<DatabaseSchema>>;

export function createPostgresDatabase(url: string, socketDir?: string) {
  const host = socketDirFromEnv(socketDir);
  const client = postgres(url, {
    max: 10,
    // Times are read in UTC whatever the server's own setting, as on Cloud SQL. Days in a book's or shop's time zone
    // are always worked out with an explicit zone.
    connection: { TimeZone: "UTC" },
    ...(host ? { host } : {}),
  });
  return { client, db: drizzle(client, { schema }) };
}

/** Anything that can run queries: the database or an open transaction. */
export type DbExecutor = Pick<AppDatabase, "insert" | "update" | "select" | "delete" | "execute">;
