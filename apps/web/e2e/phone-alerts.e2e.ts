import { createECDH, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// ADR-083. Headless Chromium has no push service to reach and always answers that notifications are blocked, so the
// browser's permission answer and push subscription are stand-ins (a real-looking Google address). The key, saving
// the phone on the server and turning it off are real. The stand-in's keys are made fresh for each run, so no
// key-shaped text sits in the repository.
function standInKeys() {
  const browser = createECDH("prime256v1");
  browser.generateKeys();
  return { p256dh: browser.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
}

test("an owner turns phone alerts on and off for this phone", async ({ page, request }) => {
  const owner = await shop(request);
  await page.addInitScript((keys) => {
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
    Notification.requestPermission = async () => "granted";
    const KEY = "e2e.push";
    const made = () => {
      const json = {
        endpoint: "https://fcm.googleapis.com/fcm/send/e2e-alerts",
        expirationTime: null,
        keys,
      };
      return {
        endpoint: json.endpoint,
        toJSON: () => json,
        unsubscribe: async () => {
          sessionStorage.removeItem(KEY);
          return true;
        },
      };
    };
    PushManager.prototype.getSubscription = async () => (sessionStorage.getItem(KEY) ? (made() as unknown as PushSubscription) : null);
    PushManager.prototype.subscribe = async () => {
      sessionStorage.setItem(KEY, "1");
      return made() as unknown as PushSubscription;
    };
  }, standInKeys());

  await signIn(page, owner.email);
  await page.goto("/app/notifications");
  const card = page.getByTestId("phone-alerts");
  await expect(card).toContainText("Get alerts on this phone");

  const saved = page.waitForResponse((response) => response.url().endsWith("/api/v1/push/subscriptions") && response.request().method() === "POST");
  await card.getByRole("button", { name: "Turn on alerts" }).click();
  expect((await saved).status()).toBe(200);
  await expect(card).toContainText("Alerts are on for this phone");

  await page.reload();
  await expect(card).toContainText("Alerts are on for this phone");

  const removed = page.waitForResponse((response) => response.url().endsWith("/api/v1/push/subscriptions") && response.request().method() === "DELETE");
  await card.getByRole("button", { name: "Turn off alerts" }).click();
  expect((await removed).status()).toBe(200);
  await expect(card).toContainText("Get alerts on this phone");
});
