import { describe, expect, it } from "vitest";
import { movedLink, movedTo } from "./moved";

describe("Bukzora moved (ADR-138)", () => {
  const origin = movedTo("https://bukzora.baseportals.app/");

  it("takes only an https address with nothing after the host", () => {
    expect(origin).toBe("https://bukzora.baseportals.app");
    expect(movedTo(undefined)).toBeNull();
    expect(movedTo("")).toBeNull();
    expect(movedTo("http://bukzora.baseportals.app")).toBeNull();
    expect(movedTo("https://bukzora.baseportals.app/app")).toBeNull();
    expect(movedTo("javascript:alert(1)")).toBeNull();
  });

  it("sends shared links to the same page on the new address, keeping what follows the ?", () => {
    const at = (path: string, search = "") => movedLink({ pathname: path, search }, origin);
    expect(at("/")).toBe("https://bukzora.baseportals.app/");
    expect(at("/vigofoods")).toBe("https://bukzora.baseportals.app/vigofoods");
    expect(at("/vigofoods/p/indomie")).toBe("https://bukzora.baseportals.app/vigofoods/p/indomie");
    expect(at("/r/abc")).toBe("https://bukzora.baseportals.app/r/abc");
    expect(at("/c", "?t=1")).toBe("https://bukzora.baseportals.app/c?t=1");
    expect(at("/join", "?token=x")).toBe("https://bukzora.baseportals.app/join?token=x");
    expect(at("/guide/sell")).toBe("https://bukzora.baseportals.app/guide/sell");
  });

  it("keeps the app's own screens, files and the API, and changes nothing when unset", () => {
    const at = (path: string) => movedLink({ pathname: path, search: "" }, origin);
    for (const path of ["/app", "/app/sell", "/me/books", "/login", "/register", "/reset-password", "/api/v1/me", "/robots.txt", "/sitemap.xml"]) expect(at(path)).toBeNull();
    expect(movedLink({ pathname: "/vigofoods", search: "" }, null)).toBeNull();
  });
});
