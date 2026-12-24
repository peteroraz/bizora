import { beforeEach, describe, expect, it } from "vitest";
import { askToConfirm, CONFIRM_EVENT, type ConfirmRequest, isScreenLocked } from "./screen-lock-event";
import { deviceLabel, forgetAllLocks, forgetLock, hasOfflinePin, lastActive, lockedHere, markActive, offlineTry, pinMatchesOffline, rememberPin, setLockedHere, setUpHidden, setUpLater } from "./screen-lock";

// ADR-125: what the phone keeps for the screen lock.

class MemoryStorage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  keys() {
    return [...this.items.keys()];
  }
}

describe("the screen lock on the phone", () => {
  let storage: MemoryStorage;
  beforeEach(() => {
    storage = new MemoryStorage();
    Object.assign(globalThis, { localStorage: storage });
  });

  it("names the device a person signed in on, in plain words", () => {
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36")).toBe("Android phone, Chrome");
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1")).toBe("iPhone, Safari");
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36")).toBe("Android phone, Samsung Internet");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0")).toBe("Windows computer, Edge");
    expect(deviceLabel(null)).toBe("");
  });

  it("keeps a slow check of the PIN, never the PIN, and counts wrong tries with no network", async () => {
    await rememberPin("u1", "2580");
    expect(hasOfflinePin("u1")).toBe(true);
    expect(JSON.stringify(storage.keys().map((key) => storage.getItem(key)))).not.toContain("2580");
    expect(await pinMatchesOffline("u1", "2580")).toBe(true);
    expect(await pinMatchesOffline("u1", "2581")).toBe(false);
    expect(await pinMatchesOffline("someone-else", "2580")).toBe(false);
    expect([offlineTry("u1"), offlineTry("u1")]).toEqual([1, 2]);
    // Opening the lock starts the count again.
    setLockedHere("u1", true);
    setLockedHere("u1", false);
    expect(offlineTry("u1")).toBe(1);
  });

  it("shares the last tap and the lock between tabs, and forgets them at sign-out", async () => {
    markActive("u1", 1_000);
    expect(lastActive("u1")).toBe(1_000);
    setLockedHere("u1", true);
    expect(lockedHere("u1")).toBe(true);
    await rememberPin("u1", "2580");
    forgetLock("u1");
    expect([lastActive("u1"), lockedHere("u1"), hasOfflinePin("u1")]).toEqual([null, false, false]);
  });

  it("forgets every lock on the phone at sign-out, but not Later", async () => {
    markActive("u1");
    setLockedHere("u2", true);
    await rememberPin("u2", "2580");
    setUpLater("u1", Date.now() + 60_000);
    forgetAllLocks();
    expect(storage.keys()).toEqual(["bukzora.lock.set-up-later.u1"]);
  });

  it("tells the screen lock apart from other refusals that also answer 423", async () => {
    const answer = (code: string, status = 423) => new Response(JSON.stringify({ error: { code } }), { status });
    expect(await isScreenLocked(answer("SCREEN_LOCKED"))).toBe(true);
    // Opening hours (ADR-034) and a shop phone held for wrong PINs (ADR-010) are not the screen lock.
    expect(await isScreenLocked(answer("OUTSIDE_OPENING_HOURS"))).toBe(false);
    expect(await isScreenLocked(answer("DEVICE_SUSPENDED"))).toBe(false);
    expect(await isScreenLocked(answer("SCREEN_LOCKED", 403))).toBe(false);
    expect(await isScreenLocked(new Response("not json", { status: 423 }))).toBe(false);
  });

  it("waits a moment for the confirm screen to load, and gives up when nothing answers", async () => {
    const target = new EventTarget();
    Object.assign(globalThis, { window: Object.assign(target, { setTimeout: globalThis.setTimeout.bind(globalThis) }), CustomEvent: globalThis.CustomEvent });
    const later = askToConfirm("void_sale", 2_000);
    // The screen arrives after 300 ms and the person confirms.
    setTimeout(() => target.addEventListener(CONFIRM_EVENT, (event) => {
      const detail = (event as CustomEvent<ConfirmRequest>).detail;
      detail.taken = true;
      detail.resolve(["void_sale", "download"].includes(detail.action));
    }), 300);
    expect(await later).toBe(true);
    expect(await askToConfirm("download", 0)).toBe(true);
    const lonely = new EventTarget();
    Object.assign(globalThis, { window: Object.assign(lonely, { setTimeout: globalThis.setTimeout.bind(globalThis) }) });
    expect(await askToConfirm("download", 300)).toBe(false);
    Reflect.deleteProperty(globalThis, "window");
  });

  it("hides the set-up note for a week after Later", () => {
    setUpLater("u1", 10_000);
    expect(setUpHidden("u1", 9_999)).toBe(true);
    expect(setUpHidden("u1", 10_001)).toBe(false);
  });
});
