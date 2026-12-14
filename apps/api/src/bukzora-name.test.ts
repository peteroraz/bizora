import { PGlite } from "@electric-sql/pglite";
import { isReservedHandle } from "@bizora/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMigrationSql } from "./db/sql.js";

/** ADR-104: Bizora is now called Bukzora. Stored text people read changes; versions people accepted do not. */
describe("ADR-104: the Bukzora name in stored text (migration 0074)", () => {
  let client: PGlite;
  const rows = async <T>(sql: string) => (await client.query<T>(sql)).rows;

  beforeAll(async () => {
    client = new PGlite();
    const migrations = await loadMigrationSql();
    const before = migrations.filter((migration) => migration.id < "0074");
    for (const migration of before) await client.exec(migration.sql);
    // Businesses that took the new name as their link name before it was kept for Bukzora.
    await client.exec(`INSERT INTO organizations (id, name, slug, handle) VALUES
      ('a1b2c3d4-0000-4000-8000-000000000001', 'Bukzora Fabrics', 'bukzora-fabrics', 'bukzora'),
      ('a1b2c3d4-0000-4000-8000-000000000002', 'Bukzora Ada', 'bukzora-ada', 'bukzora-ada'),
      ('a1b2c3d4-0000-4000-8000-000000000003', 'Ada Stores', 'ada-stores', 'ada-stores')`);
    for (const migration of migrations.filter((m) => m.id >= "0074")) await client.exec(migration.sql);
  });
  afterAll(async () => client.close());

  it("changes ability and plan descriptions, and the name on Bukzora's receipts", async () => {
    expect(await rows("SELECT code FROM permissions WHERE description LIKE '%Bizora%'")).toEqual([]);
    expect(await rows("SELECT description FROM permissions WHERE code = 'online.manage'")).toEqual([{ description: "Turn the Bukzora Online storefront on or off and choose what it shows" }]);
    expect(await rows("SELECT code FROM plans WHERE description LIKE '%Bizora%'")).toEqual([]);
    expect(await rows("SELECT description FROM plans WHERE code = 'growth'")).toEqual([{ description: "For a growing shop: more shops, staff and reads, Bukzora Online and WhatsApp sending." }]);
    await client.exec("INSERT INTO billing_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING");
    expect(await rows("SELECT company_name FROM billing_settings")).toEqual([{ company_name: "Bukzora" }]);
  });

  it("adds a new version of the payment conditions and refund policy and leaves the accepted one as it was", async () => {
    const terms = await rows<{ version: number; payment_conditions: string; refund_policy: string; reason: string }>("SELECT * FROM billing_terms ORDER BY version");
    expect(terms.map((row) => row.version)).toEqual([1, 2]);
    const [first, second] = terms;
    expect(first!.refund_policy).toContain("Bizora");
    expect(`${second!.payment_conditions} ${second!.refund_policy}`).not.toContain("Bizora");
    expect(second!.refund_policy).toBe(first!.refund_policy.replaceAll("Bizora", "Bukzora"));
    expect(second!.reason).toContain("Bukzora");
  });

  it("keeps the bukzora link name for Bukzora and moves businesses that had it", async () => {
    const handles = (await rows<{ name: string; handle: string }>("SELECT name, handle FROM organizations ORDER BY name")).map((row) => [row.name, row.handle]);
    expect(handles[0]).toEqual(["Ada Stores", "ada-stores"]);
    expect(handles[1]![1]).toMatch(/^shop-ada-a1b2c3$/);
    expect(handles[2]![1]).toMatch(/^shop-a1b2c3$/);
    expect(isReservedHandle("bukzora")).toBe(true);
    expect(isReservedHandle("bukzora-lagos")).toBe(true);
    expect(isReservedHandle("ada-stores")).toBe(false);
  });
});
