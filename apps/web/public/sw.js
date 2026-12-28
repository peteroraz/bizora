/*
 * Bukzora service worker (ADR-015, ADR-105).
 * - Built files (/_next/static, icons) are cached the first time they load; their names change with every release.
 * - Screens people use with no network are kept on the phone (PAGES): the main screens, and the product, customer,
 *   debtor and sale pages once opened. The app asks for them to be saved ("warm") so they are there even when they
 *   were only reached by tapping, which never loads a whole page. Any other screen shows a short "no network" page.
 * - Answers from the API that those screens read are kept too (READS), so they show what the phone saw last. An
 *   answer from the phone carries the header x-bukzora-saved-at, and the app says it is a saved copy.
 * - A weak network: a saved screen or answer is used after a few seconds instead of waiting. For a short while after
 *   the network failed outright, the saved copy is used at once while the network is tried in the background.
 * - Saved screens and answers are deleted when someone signs out, locks a shop device, turns off Shop mode or
 *   switches business or shop (message "purge-pages"). After a shop phone locks, its screens open the PIN screen.
 * - Offline voice files (/voice/, ADR-040) are kept in their own cache by the voice set-up, not here; they are served
 *   from that cache first so voice works with no network, and an update of this worker never deletes them.
 * - Phone alerts (ADR-083): shows each push as a notification, worded with the texts the app hands over (message
 *   "alert-texts", kept in their own cache), and opens the right screen when tapped. Alerts stop on sign-out and
 *   when a shop phone locks ("purge-pages").
 * Cache names keep "bizora-": they are internal, and renaming them would empty every phone's saved copies.
 */
const VERSION = "v4";
const STATIC_CACHE = `bizora-static-${VERSION}`;
const PAGES_CACHE = `bizora-pages-${VERSION}`;
const READS_CACHE = `bizora-reads-${VERSION}`;
const ALERTS_CACHE = "bizora-alerts";
const ALERT_TEXTS = "/__bizora/alert-texts";
const LOCKED = "/__bizora/locked";
const SAVED_AT = "x-bukzora-saved-at";
const SHARE_CACHE = "bizora-share";
const SHARED_RECEIPT = "/__bizora/shared-receipt";

/**
 * Screens kept for use with no network: the shop's main screens (lib/offline/screens.ts), the shop PIN screen, the
 * My Books home (ADR-115) and its receipt screen, where a receipt goes to pick its book (ADR-128). Pages of one
 * record, and a book's pages, are kept once opened or warmed (OFFLINE_RECORDS).
 */
const OFFLINE_PAGES = [
  "/app",
  "/app/sales",
  "/app/sales/new",
  "/app/stock",
  "/app/stock/new",
  "/app/stock/counts",
  "/app/stock/delivery",
  "/app/customers",
  "/app/customers/new",
  "/app/debtors",
  "/app/money",
  "/app/notifications",
  "/me",
  "/me/share",
  "/shop",
];
const ID = "[0-9a-fA-F-]{36}";
/** Header the app sends for an answer that must come from the network, not the saved copy. */
const FRESH = "x-bukzora-fresh";
const OFFLINE_RECORDS = [
  new RegExp(`^/app/stock/${ID}$`),
  new RegExp(`^/app/customers/${ID}$`),
  new RegExp(`^/app/debtors/${ID}$`),
  new RegExp(`^/app/sales/${ID}$`),
  new RegExp(`^/me/spaces/${ID}$`),
  new RegExp(`^/me/spaces/${ID}/records/new$`),
  new RegExp(`^/me/spaces/${ID}/records/${ID}$`),
];

/** API answers never kept: sign-in, devices, downloads, sending work, alerts, AI, and lists kept elsewhere. */
const NOT_KEPT = [
  "/api/v1/auth/",
  "/api/v1/shop/",
  "/api/v1/shop-devices",
  "/api/v1/exports/",
  "/api/v1/products/export",
  "/api/v1/products/sync",
  "/api/v1/customers/directory",
  "/api/v1/sync/",
  "/api/v1/push/",
  "/api/v1/me/push/",
  "/api/v1/me/pilot-feedback",
  "/api/v1/telemetry/",
  "/api/v1/zora/",
  "/api/v1/captures",
  "/api/v1/public/",
  "/api/v1/support",
  "/api/v1/organizations/current/handle-check",
];

/** How long to wait for the network before using a saved copy, and how long to trust that the network is down. */
const PAGE_WAIT_MS = 5_000;
const READ_WAIT_MS = 8_000;
const DOWN_FOR_MS = 20_000;
/** At most this many saved screens, answers and built files; the oldest go first. */
const MAX_PAGES = 80;
const MAX_READS = 300;
const MAX_STATIC = 500;
/**
 * A screen saved this recently is not fetched again when the app asks to save it, to spare data: a screen holds no
 * figures (those are answers, above) and is refreshed whenever it is opened with a network.
 */
const FRESH_MS = 6 * 3_600_000;

let downUntil = 0;

const OFFLINE_HTML = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Bukzora</title><body style="font-family:system-ui,sans-serif;padding:2rem;max-width:28rem;margin:auto"><h1 style="font-size:1.25rem">No network</h1><p>This screen is not saved on this phone yet. Screens you open while online are saved for next time.</p><p>Sales, stock, customers and debts you record with no network are kept and sent when the network is back.</p><p><a href="/app">Go to Home</a> · <a href="/app/sales/new">New sale</a> · <a href="/me">My books</a></p></body></html>`;
/** The same for My Books and groups: nothing about shops (ADR-133). */
const OFFLINE_ME_HTML = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Bukzora</title><body style="font-family:system-ui,sans-serif;padding:2rem;max-width:28rem;margin:auto"><h1 style="font-size:1.25rem">No network</h1><p>This screen needs the network, or it is not saved on this phone yet. Screens you open while online are saved for next time.</p><p>Records you add in a book with no network are kept on this phone and sent when the network is back. Groups need the network for now.</p><p><a href="/me">My books</a></p></body></html>`;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("bizora-") && !key.startsWith("bizora-voice-") && key !== ALERTS_CACHE && key !== SHARE_CACHE && !key.endsWith(VERSION)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function savedPage(pathname) {
  return OFFLINE_PAGES.includes(pathname) || OFFLINE_RECORDS.some((pattern) => pattern.test(pathname));
}

function keptRead(url) {
  // Who is signed in is kept, so Home and My Books can greet them; nothing else about signing in is.
  if (url.pathname === "/api/v1/auth/me" || url.pathname === "/api/v1/auth/account") return true;
  return url.pathname.startsWith("/api/v1/") && !NOT_KEPT.some((prefix) => url.pathname.startsWith(prefix));
}

/** One saved copy per screen, whatever its search (?q=, ?_rsc=): the screen reads its own search itself. */
function pageKey(url) {
  return new Request(`${self.location.origin}${url.pathname}`);
}

function down() {
  return Date.now() < downUntil;
}

/** A copy of the response marked with the time it was saved. The body is read once, here. */
async function stamped(response) {
  const headers = new Headers(response.headers);
  headers.set(SAVED_AT, new Date().toISOString());
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers });
}

/** Keeps a cache to `max` entries, oldest first out, so copies do not pile up (ADR-105). */
async function trim(cache, max) {
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(old);
}

async function keep(cacheName, key, response, max) {
  try {
    const cache = await caches.open(cacheName);
    await cache.delete(key);
    await cache.put(key, await stamped(response));
    await trim(cache, max);
  } catch {
    // Storage full or the response could not be read: the phone keeps what it had.
  }
}

/** The network, but no longer than `waitMs` when a saved copy can stand in. Rejects on failure or time-out. */
function network(request, waitMs) {
  return new Promise((resolve, reject) => {
    const timer = waitMs ? setTimeout(() => reject(new Error("slow")), waitMs) : 0;
    fetch(request).then(
      (response) => {
        clearTimeout(timer);
        downUntil = 0;
        resolve(response);
      },
      (error) => {
        clearTimeout(timer);
        downUntil = Date.now() + DOWN_FOR_MS;
        reject(error);
      },
    );
  });
}

/**
 * Network first, saved copy second. With a saved copy, the network gets `waitMs`; when the network was down a moment
 * ago, the saved copy is used at once and the network is still tried, to refresh the copy for next time.
 */
async function networkOrSaved(request, cacheName, key, waitMs, save, max) {
  const cache = await caches.open(cacheName);
  const saved = await cache.match(key);
  const attempt = fetch(request).then((response) => {
    downUntil = 0;
    if (save(response)) void keep(cacheName, key, response.clone(), max);
    return response;
  });
  attempt.catch(() => {
    downUntil = Date.now() + DOWN_FOR_MS;
  });
  if (saved && down()) {
    attempt.catch(() => undefined);
    return saved;
  }
  if (!saved) return attempt;
  try {
    return await Promise.race([
      attempt,
      // Slow is not down: only this answer comes from the saved copy, the next one tries the network as usual.
      new Promise((_, reject) => setTimeout(() => reject(new Error("slow")), waitMs)),
    ]);
  } catch {
    return saved;
  }
}

const savePage = (response) => response.ok && !response.redirected && (response.headers.get("content-type") || "").includes("text/html");
const saveRead = (response) => response.ok && (response.headers.get("content-type") || "").includes("application/json");

async function lockedScreen() {
  const cache = await caches.open(PAGES_CACHE);
  if (!(await cache.match(LOCKED))) return null;
  return cache.match(pageKey(new URL("/shop", self.location.origin)));
}

/**
 * A receipt shared from another app (Android: Share › Bukzora, ADR-116). The file waits in its own cache, never sent
 * anywhere, until the person picks a book for it on /me/share; that page takes it and deletes it.
 */
async function takeShare(request) {
  try {
    const form = await request.formData();
    const file = form.getAll("receipt").find((item) => typeof item === "object" && item.size > 0);
    if (file) {
      const cache = await caches.open(SHARE_CACHE);
      await cache.put(SHARED_RECEIPT, new Response(file, { headers: { "content-type": file.type || "application/octet-stream", "x-file-name": encodeURIComponent((file.name || "receipt").slice(0, 200)) } }));
    }
  } catch {
    // Nothing usable was shared: the page says so.
  }
  return Response.redirect("/me/share", 303);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method === "POST" && url.origin === self.location.origin && url.pathname === "/me/share") {
    event.respondWith(takeShare(request));
    return;
  }
  if (request.method !== "GET") return;
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/api/")) {
    if (!keptRead(url)) return;
    // The app asks for a fresh answer when it has just seen the network work (records sent, ADR-115): the saved copy
    // is skipped, and the answer still refreshes it.
    if (request.headers.get(FRESH) === "1") {
      event.respondWith(
        fetch(request).then((response) => {
          downUntil = 0;
          if (saveRead(response)) void keep(READS_CACHE, request, response.clone(), MAX_READS);
          return response;
        }),
      );
      return;
    }
    event.respondWith(networkOrSaved(request, READS_CACHE, request, READ_WAIT_MS, saveRead, MAX_READS));
    return;
  }
  if (url.pathname.startsWith("/voice/")) {
    event.respondWith(caches.match(event.request).then((saved) => saved || fetch(event.request)));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icon") || url.pathname === "/manifest.webmanifest") {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) void cache.put(request, response.clone()).then(() => trim(cache, MAX_STATIC));
        return response;
      }),
    );
    return;
  }

  const navigation = request.mode === "navigate";
  const keepIt = savedPage(url.pathname);
  if (navigation) {
    event.respondWith(
      (async () => {
        if (keepIt) {
          try {
            const response = await networkOrSaved(request, PAGES_CACHE, pageKey(url), PAGE_WAIT_MS, savePage, MAX_PAGES);
            // Someone signed in again on a locked shop phone: its screens open as usual.
            if (savePage(response) && !response.headers.get(SAVED_AT) && url.pathname.startsWith("/app")) void caches.open(PAGES_CACHE).then((cache) => cache.delete(LOCKED));
            return response;
          } catch {
            // No network and no saved copy: below.
          }
        } else {
          try {
            return await network(request, 0);
          } catch {
            // Below.
          }
        }
        if (url.pathname.startsWith("/app")) {
          const shop = await lockedScreen();
          if (shop) return shop;
        }
        return new Response(url.pathname.startsWith("/me") || url.pathname === "/join" ? OFFLINE_ME_HTML : OFFLINE_HTML, { headers: { "content-type": "text/html; charset=utf-8" } });
      })(),
    );
    return;
  }
  // A screen reached by tapping. With no network, or a slow one when the screen is saved, it fails, and the app then
  // opens the whole page, which comes from the saved copy above. Its answer is never kept: it depends on where the
  // tap came from.
  if (keepIt && request.headers.get("RSC") === "1") {
    event.respondWith(
      (async () => {
        const saved = await (await caches.open(PAGES_CACHE)).match(pageKey(url));
        if (saved && down()) return Response.error();
        try {
          return await network(request, saved ? PAGE_WAIT_MS : 0);
        } catch {
          return Response.error();
        }
      })(),
    );
  }
});

async function purge(locked) {
  const pages = await caches.open(PAGES_CACHE);
  // Everything but the shop PIN screen shows a signed-in person's details, so it goes.
  // The lock mark stays until someone signs in again.
  for (const request of await pages.keys()) {
    const path = new URL(request.url).pathname;
    if (path !== "/shop" && path !== LOCKED) await pages.delete(request);
  }
  if (locked) await pages.put(LOCKED, new Response("1"));
  await caches.delete(READS_CACHE);
  // A shared receipt nobody picked a book for goes too.
  await caches.delete(SHARE_CACHE);
}

/** The built files a saved screen needs, so it can run with no network even if it was never opened here. */
async function warmFiles(html) {
  const cache = await caches.open(STATIC_CACHE);
  const files = new Set(html.match(/\/_next\/static\/[^"'\s)\\<>]+/g) || []);
  for (const file of files) {
    if (await cache.match(file)) continue;
    try {
      const response = await fetch(file);
      if (response.ok) await cache.put(file, response);
    } catch {
      return;
    }
  }
  await trim(cache, MAX_STATIC);
}

/** Saves screens the app asked for, unless saved in the last few hours. The app asks only while someone is signed in. */
async function warmPages(paths) {
  const pages = await caches.open(PAGES_CACHE);
  await pages.delete(LOCKED);
  for (const path of paths) {
    const url = new URL(path, self.location.origin);
    if (!savedPage(url.pathname)) continue;
    const key = pageKey(url);
    const saved = await pages.match(key);
    const at = saved ? Date.parse(saved.headers.get(SAVED_AT) || "") : NaN;
    if (saved && Date.now() - at < FRESH_MS) continue;
    try {
      const response = await fetch(url.pathname, { credentials: "include" });
      // A screen the person may not open sends them elsewhere: nothing is saved for it.
      if (!savePage(response)) continue;
      await warmFiles(await response.clone().text());
      await keep(PAGES_CACHE, key, response, MAX_PAGES);
    } catch {
      return; // Offline again; the next visit will try.
    }
  }
}

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "purge-pages") {
    event.waitUntil(
      Promise.all([
        purge(data.locked === true),
        // Alerts are personal too.
        self.registration.pushManager
          .getSubscription()
          .then((subscription) => subscription && subscription.unsubscribe())
          .catch(() => undefined),
      ]),
    );
  }
  if (data.type === "alert-texts" && data.texts) {
    event.waitUntil(caches.open(ALERTS_CACHE).then((cache) => cache.put(ALERT_TEXTS, new Response(JSON.stringify(data.texts), { headers: { "content-type": "application/json" } }))));
  }
  if (data.type === "warm") {
    event.waitUntil(
      (async () => {
        const staticCache = await caches.open(STATIC_CACHE);
        for (const url of data.urls || []) {
          if (!(await staticCache.match(url))) {
            try {
              const response = await fetch(url);
              if (response.ok) await staticCache.put(url, response);
            } catch {
              // Offline again; the next visit will try.
            }
          }
        }
        // A different person, business or shop than the saved copies were made for: those go first.
        if (data.purge) await purge(false);
        const paths = [...(data.pages || []), ...(data.page ? [data.page] : [])];
        if (paths.length) await warmPages(paths);
        // Tell the page, so tests (and nothing else) can wait for it.
        if (event.source && "postMessage" in event.source) event.source.postMessage({ type: "warmed", paths });
      })(),
    );
  }
});

async function alertTexts() {
  try {
    const saved = await (await caches.open(ALERTS_CACHE)).match(ALERT_TEXTS);
    return saved ? await saved.json() : null;
  } catch {
    return null;
  }
}

/** A screen of this app; anything else opens the notifications list. */
function alertPage(url) {
  return typeof url === "string" && url.startsWith("/app") && !url.startsWith("//") ? url : "/app/notifications";
}

self.addEventListener("push", (event) => {
  let alert = {};
  try {
    alert = event.data ? event.data.json() : {};
  } catch {
    alert = {};
  }
  event.waitUntil(
    (async () => {
      const texts = (await alertTexts()) || {};
      const values = Object.assign({}, alert.values || {});
      if (!values.name) values.name = texts.someone || "";
      const template = texts.kind && typeof alert.key === "string" ? texts.kind[alert.key] : null;
      const body = template ? template.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? "")) : texts.fallback || "";
      // Every push must show something: browsers stop delivering to sites that push silently.
      await self.registration.showNotification(alert.business || "Bukzora", {
        body,
        tag: alert.id,
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        data: { url: alertPage(alert.url) },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = alertPage(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const mine = open.find((client) => new URL(client.url).origin === self.location.origin);
      if (mine) {
        await mine.focus();
        if ("navigate" in mine) return mine.navigate(url).catch(() => self.clients.openWindow(url));
        return undefined;
      }
      return self.clients.openWindow(url);
    })(),
  );
});
