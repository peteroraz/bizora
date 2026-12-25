import { Permission } from "@bizora/contracts";
import { describe, expect, it } from "vitest";
import { offlineScreens } from "./screens";

describe("ADR-105: screens kept on the phone for use with no network", () => {
  it("keeps the screens of the parts of the app this person has, and the new-record screens they may use", () => {
    expect(offlineScreens(["home", "sales", "customers"], [Permission.SALES_CREATE])).toEqual(["/app", "/app/sales", "/app/sales/new", "/app/customers", "/app/customers/new", "/app/notifications"]);
    const owner = offlineScreens(
      ["home", "sales", "stock", "customers", "debtors", "money"],
      [Permission.PRODUCTS_MANAGE, Permission.STOCK_COUNT, Permission.STOCK_RECEIVE, Permission.PURCHASES_MANAGE],
    );
    expect(owner).toEqual(["/app", "/app/sales", "/app/sales/new", "/app/stock", "/app/stock/new", "/app/stock/counts", "/app/stock/delivery", "/app/customers", "/app/customers/new", "/app/debtors", "/app/money", "/app/notifications"]);
    // Stock in without buying: no delivery screen, as online.
    expect(offlineScreens(["stock"], [Permission.STOCK_RECEIVE])).toEqual(["/app", "/app/stock", "/app/notifications"]);
  });

  it("are the same screens the service worker keeps", async () => {
    const { readFileSync } = await import("node:fs");
    const worker = readFileSync(new URL("../../../public/sw.js", import.meta.url), "utf8");
    const kept = JSON.parse(worker.slice(worker.indexOf("const OFFLINE_PAGES = [") + "const OFFLINE_PAGES = ".length, worker.indexOf("];", worker.indexOf("const OFFLINE_PAGES")) + 1).replace(/,\s*]$/, "]")) as string[];
    const all = offlineScreens(["sales", "stock", "customers", "debtors", "money"], [Permission.PRODUCTS_MANAGE, Permission.STOCK_COUNT, Permission.STOCK_RECEIVE, Permission.PURCHASES_MANAGE]);
    // Besides the shop's screens: the shop PIN screen, the My Books home (ADR-115) and its receipt screen (ADR-128).
    expect([...all, "/shop", "/me", "/me/share"].sort()).toEqual([...kept].sort());
  });
});
