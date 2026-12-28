import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boot, type Harness } from "./test-support.js";

/**
 * Every table that belongs to a book or group (it has a space_id) keeps each space's rows apart in the database itself
 * (ADR-107): row-level security on, and a policy for the space role. A new space table without them fails here.
 */
describe("space tables keep each space's rows apart (ADR-107)", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await boot();
  });

  afterAll(async () => {
    await h.close();
  });

  it("has row-level security and a space policy on every table with a space_id", async () => {
    // Not a space's own rows, though they name one: audit events (written as the tables' owner, never read by the
    // space role) and a person's notifications (theirs, read as the tables' owner filtered by the person, ADR-112).
    const notSpaceTables = ["audit_events", "account_notifications"];
    const { rows } = await h.client.query<{ table_name: string; secured: boolean; policies: number }>(`
      SELECT c.relname AS table_name, c.relrowsecurity AS secured,
        (SELECT count(*)::int FROM pg_policies p WHERE p.tablename = c.relname AND 'bukzora_spaces' = ANY (p.roles)) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND EXISTS (SELECT 1 FROM information_schema.columns col WHERE col.table_schema = 'public' AND col.table_name = c.relname AND col.column_name = 'space_id')
      ORDER BY c.relname`);
    const open = rows.filter((row) => !notSpaceTables.includes(row.table_name) && (!row.secured || row.policies === 0)).map((row) => row.table_name);
    expect(rows.length).toBeGreaterThan(10);
    expect(open).toEqual([]);
  });
});
