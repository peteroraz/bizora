import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A browser where every request, renewal included, comes back signed out: what the old page sees mid-switch. */
function signedOutEverywhere() {
  const location = { href: "http://localhost/app/stock", pathname: "/app/stock", search: "" };
  vi.stubGlobal("window", { location, localStorage: { getItem: () => null } });
  vi.stubGlobal("navigator", {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "Session revoked." } }), { status: 401 })),
  );
  return location;
}

describe("a request that comes back signed out", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens the sign-in page when renewing fails", async () => {
    const location = signedOutEverywhere();
    const { api } = await import("./api");
    await api("/api/v1/notifications");
    expect(location.href).toBe("/login?reason=session&returnTo=%2Fapp%2Fstock");
  });

  it("stays put while the person is switching shop, then behaves as usual if the switch did not happen", async () => {
    const location = signedOutEverywhere();
    const { api, beginSwitch } = await import("./api");
    const stay = beginSwitch();
    const response = await api("/api/v1/notifications");
    expect(response.status).toBe(401);
    expect(location.href).toBe("http://localhost/app/stock");
    stay();
    stay();
    await api("/api/v1/notifications");
    expect(location.href).toBe("/login?reason=session&returnTo=%2Fapp%2Fstock");
  });
});

describe("the support code of the last error (ADR-086)", () => {
  beforeEach(() => {
    vi.resetModules();
    const store = new Map<string, string>();
    vi.stubGlobal("window", { location: { href: "", pathname: "/app", search: "" } });
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) });
    vi.stubGlobal("navigator", {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the first 8 characters of the request id for half an hour", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 409, headers: { "x-correlation-id": "AB12CD34-0000-4000-8000-000000000000" } })));
    const { api, lastErrorCode } = await import("./api");
    await api("/api/v1/sales", { method: "POST", body: "{}" });
    expect(lastErrorCode()).toBe("ab12cd34");
    expect(lastErrorCode(Date.now() + 31 * 60_000)).toBeNull();
  });

  it("ignores answers that worked, background calls and signed-out answers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "x-correlation-id": "11111111-0000" } })));
    const { api, lastErrorCode, rememberError } = await import("./api");
    await api("/api/v1/sales");
    expect(lastErrorCode()).toBeNull();
    rememberError({ status: 401, headers: new Headers({ "x-correlation-id": "22222222-0000" }) });
    expect(lastErrorCode()).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500, headers: { "x-correlation-id": "33333333-0000" } })));
    await api("/api/v1/sync/push", { method: "POST" }, { background: true });
    expect(lastErrorCode()).toBeNull();
  });
});

describe("ADR-105: a slow or missing network", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("gives up after the time limit as if there were no network, so work can be kept on the phone", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { location: { href: "http://localhost/app", pathname: "/app", search: "" }, localStorage: { getItem: () => null } });
    vi.stubGlobal("navigator", {});
    vi.stubGlobal(
      "fetch",
      vi.fn((_path: string, init: RequestInit) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))),
    );
    const { api, WRITE_WAIT_MS } = await import("./api");
    const { isNetworkFailure } = await import("./offline/sync");
    const sending = api("/api/v1/sales", { method: "POST", body: "{}" }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS);
    const error = await sending;
    expect(error).toBeInstanceOf(TypeError);
    expect(isNetworkFailure(error)).toBe(true);
  });

  it("tells the screen when an answer is the phone's saved copy, and when it is fresh again", async () => {
    const heard: (string | null)[] = [];
    vi.stubGlobal("window", {
      location: { href: "http://localhost/app", pathname: "/app", search: "" },
      localStorage: { getItem: () => null },
      dispatchEvent: (event: CustomEvent<{ savedAt: string | null }>) => heard.push(event.detail.savedAt),
    });
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("CustomEvent", class<T> { constructor(public type: string, public init: { detail: T }) {} get detail() { return this.init.detail; } });
    const answers = [
      new Response("{}", { headers: { "x-bukzora-saved-at": "2026-12-15T09:00:00.000Z" } }),
      new Response("{}"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => answers.shift()));
    const { api } = await import("./api");
    await api("/api/v1/debtors");
    await api("/api/v1/debtors");
    expect(heard).toEqual(["2026-12-15T09:00:00.000Z", null]);
  });
});
