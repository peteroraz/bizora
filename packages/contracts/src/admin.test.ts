import { describe, expect, it } from "vitest";
import { ADMIN_ROLES, adminAbilities, adminCan, adminStaffAddSchema } from "./admin.js";

describe("Admin portal roles (ADR-037)", () => {
  it("gives each role only its own abilities", () => {
    expect(adminAbilities(["viewer"])).toEqual(["businesses.read", "people.read", "plans.read", "inbox.read", "cases.read"]);
    expect(adminCan(["support"], "devices.stop")).toBe(true);
    expect(adminCan(["support"], "audit.read")).toBe(false);
    expect(adminCan(["operations"], "audit.read")).toBe(true);
    expect(adminCan(["finance", "viewer"], "support.act")).toBe(false);
    expect(adminAbilities(["super_admin"])).toHaveLength(23);
    // ADR-097: the Auditor reads and sees upgrade timelines, but changes nothing; finance acts but sees no timeline.
    expect(adminAbilities(["auditor"])).toEqual(["businesses.read", "people.read", "audit.read", "plans.read", "billing.read", "upgrades.audit", "inbox.read"]);
    expect(adminCan(["finance"], "upgrades.audit")).toBe(false);
    expect(adminCan(["finance", "auditor"], "terms.manage")).toBe(false);
    // What Bukzora costs (ADR-093): super admins, finance and operations read; super admins and finance change prices.
    expect(adminCan(["operations"], "costs.read")).toBe(true);
    expect(adminCan(["operations"], "costs.manage")).toBe(false);
    expect(adminCan(["finance"], "costs.manage")).toBe(true);
    expect(adminCan(["support", "viewer"], "costs.read")).toBe(false);
    // Suspending a business (ADR-071): operations and super admins only, never support, finance or viewers.
    expect(adminCan(["operations"], "business.suspend")).toBe(true);
    expect(adminCan(["support"], "business.suspend")).toBe(false);
    expect(adminCan(["finance", "viewer"], "business.reinstate")).toBe(false);
    expect(adminCan(["owner"], "businesses.read")).toBe(false);
    // Messages in the app (ADR-102): support, operations and super admins; never finance, viewers or auditors.
    expect(adminCan(["support"], "business.message")).toBe(true);
    expect(adminCan(["operations"], "business.message")).toBe(true);
    expect(adminCan(["finance", "viewer", "auditor"], "business.message")).toBe(false);
    // Taking a storefront down (ADR-078): support may, finance and viewers may not.
    expect(adminCan(["support"], "storefront.take_down")).toBe(true);
    expect(adminCan(["finance", "viewer"], "storefront.take_down")).toBe(false);
    // The support inbox (ADR-085): viewers read, support and operations act, finance neither.
    expect(adminCan(["viewer"], "cases.act")).toBe(false);
    expect(adminCan(["support"], "cases.act")).toBe(true);
    expect(adminCan(["finance"], "cases.read")).toBe(false);
    // Plans and payments (ADR-087): everyone reads plans; Finance and super admins change plans and record payments.
    expect(adminCan(["finance"], "billing.manage")).toBe(true);
    expect(adminCan(["finance"], "plans.manage")).toBe(true);
    expect(adminCan(["support", "operations", "viewer"], "billing.read")).toBe(false);
    expect(adminCan(["support"], "plans.manage")).toBe(false);
  });

  it("only accepts known roles and real emails when adding staff", () => {
    expect(adminStaffAddSchema.parse({ email: " Ama@Bizora.test ", name: "Ama", roles: ["support"] }).email).toBe("ama@bizora.test");
    expect(adminStaffAddSchema.safeParse({ email: "ama@bizora.test", name: "Ama", roles: [] }).success).toBe(false);
    expect(adminStaffAddSchema.safeParse({ email: "ama@bizora.test", name: "Ama", roles: ["OWNER"] }).success).toBe(false);
    expect(ADMIN_ROLES).toContain("super_admin");
  });
});
