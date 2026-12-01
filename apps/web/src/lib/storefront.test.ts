import { afterEach, describe, expect, it, vi } from "vitest";

const incoming = new Map<string, string>();
vi.mock("next/headers", () => ({ headers: async () => ({ get: (name: string) => incoming.get(name) ?? null }) }));

const { siteOrigin } = await import("./storefront");

describe("ADR-078: the site's own address in shared links and the sitemap", () => {
  afterEach(() => {
    incoming.clear();
    vi.unstubAllEnvs();
  });

  it("uses the configured address and ignores a forged forwarded host", async () => {
    vi.stubEnv("PUBLIC_WEB_ORIGIN", "https://bizora-staging.baseportals.app/");
    incoming.set("host", "bizora-staging.baseportals.app");
    incoming.set("x-forwarded-host", "evil.example");
    expect(await siteOrigin()).toBe("https://bizora-staging.baseportals.app");
  });

  it("without one, uses the request's own host, never the forwarded one", async () => {
    vi.stubEnv("PUBLIC_WEB_ORIGIN", "");
    incoming.set("host", "shop.example.com");
    incoming.set("x-forwarded-host", "evil.example");
    incoming.set("x-forwarded-proto", "javascript");
    expect(await siteOrigin()).toBe("https://shop.example.com");
    incoming.set("host", "localhost:3000");
    expect(await siteOrigin()).toBe("http://localhost:3000");
  });

  it("does not take a configured value that is not a plain web address", async () => {
    vi.stubEnv("PUBLIC_WEB_ORIGIN", "https://bizora.example/path");
    incoming.set("host", "bizora.example");
    expect(await siteOrigin()).toBe("https://bizora.example");
  });
});
