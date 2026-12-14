import { api } from "./api";
import { isShopMode } from "./shop-mode";

/**
 * Phone alerts (ADR-083). The phone's browser makes a push address for Bukzora; the API keeps it for the person and
 * business signed in, and sends each new notification there. The service worker (public/sw.js) shows it, worded
 * from the app's own texts, which this file hands it.
 */
export type AlertState = "unsupported" | "install-first" | "blocked" | "off" | "on";

/** The notification wording the service worker uses: `notifications.kind`, "someone", and a fallback. */
export type AlertTexts = { kind: Record<string, string>; someone: string; fallback: string };

function supported() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** iPhones and iPads only allow alerts for apps added to the Home Screen. */
function needsHomeScreen() {
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return apple && !window.matchMedia("(display-mode: standalone)").matches;
}

async function registration() {
  return navigator.serviceWorker.ready;
}

function keyBytes(base64url: string) {
  const text = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

async function publicKey(): Promise<string | null> {
  const response = await api("/api/v1/push/key", {}, { background: true }).catch(() => null);
  if (!response?.ok) return null;
  return ((await response.json()) as { data: { publicKey: string | null } }).data.publicKey;
}

async function save(subscription: PushSubscription) {
  const response = await api("/api/v1/push/subscriptions", { method: "POST", body: JSON.stringify(subscription.toJSON()) }, { background: true });
  return response.ok;
}

function handTexts(target: ServiceWorkerRegistration, texts: AlertTexts) {
  target.active?.postMessage({ type: "alert-texts", texts });
}

/** Whether alerts are offered and on for this phone. Null: the app does not offer them (not set up, Shop mode). */
export async function alertState(): Promise<AlertState | null> {
  if (isShopMode()) return null;
  if (!supported()) return needsHomeScreen() ? "install-first" : "unsupported";
  if (!(await publicKey())) return null;
  if (Notification.permission === "denied") return "blocked";
  const subscription = await (await registration()).pushManager.getSubscription();
  return Notification.permission === "granted" && subscription ? "on" : "off";
}

/** Asks the phone for permission and turns alerts on. Returns the new state. */
export async function turnOnAlerts(texts: AlertTexts): Promise<AlertState> {
  const key = await publicKey();
  if (!key) return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
  const target = await registration();
  const subscription = (await target.pushManager.getSubscription()) ?? (await target.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  handTexts(target, texts);
  return (await save(subscription)) ? "on" : "off";
}

/** Turns alerts off for this phone, here and on the server. */
export async function turnOffAlerts(): Promise<AlertState> {
  if (!supported()) return "unsupported";
  const subscription = await (await registration()).pushManager.getSubscription();
  if (subscription) {
    await api("/api/v1/push/subscriptions", { method: "DELETE", body: JSON.stringify({ endpoint: subscription.endpoint }) }, { background: true }).catch(() => null);
    await subscription.unsubscribe().catch(() => false);
  }
  return "off";
}

/**
 * When alerts are on: tells the server again which person and business this phone is signed in to (after a switch
 * of business, or a new push address from the browser), and gives the service worker this release's wording.
 */
export async function refreshAlerts(texts: AlertTexts) {
  if (!supported() || isShopMode() || Notification.permission !== "granted") return;
  const target = await registration();
  const subscription = await target.pushManager.getSubscription();
  if (!subscription) return;
  handTexts(target, texts);
  await save(subscription).catch(() => false);
}

/** On sign-out: the next person on this phone must not get this person's alerts. */
export async function forgetAlerts() {
  if (!supported() || Notification.permission !== "granted") return;
  await turnOffAlerts().catch(() => undefined);
}
