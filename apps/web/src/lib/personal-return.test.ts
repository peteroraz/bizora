import { describe, expect, it } from "vitest";
import { safePersonalReturn } from "./shop-mode";

// After signing in from an invite, people go back to it or to My Books and groups, never anywhere else (ADR-132).
describe("safePersonalReturn", () => {
  it("allows My Books, groups and invite pages", () => {
    expect(safePersonalReturn("/join?token=abc")).toBe("/join?token=abc");
    expect(safePersonalReturn("/me/groups/1/officers")).toBe("/me/groups/1/officers");
    expect(safePersonalReturn("/me")).toBe("/me");
  });

  it("refuses other sites and other places", () => {
    for (const value of [null, "", "//evil.test/me", "https://evil.test/join", "/\\evil.test", "/app", "/mexico", "/joinus", "me/groups"]) {
      expect(safePersonalReturn(value)).toBeNull();
    }
  });
});
