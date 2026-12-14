import { expect, test } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// ADR-083: the service worker shows a pushed alert. The headless shell cannot show notifications; full Chromium's
// headless mode can, and DevTools delivers the push as a push service would.
test.use({ channel: "chromium" });

test("worded like the notifications list, opening the right screen", async ({ page, context, request }) => {
  const owner = await shop(request);
  await context.grantPermissions(["notifications"]);
  await signIn(page, owner.email);
  await page.goto("/app/notifications");
  await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
  // What the app hands the service worker when alerts are on: its own wording from en.json.
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    registration.active?.postMessage({
      type: "alert-texts",
      texts: {
        kind: { paid: "{number} is paid ({name}). Goods can be given out." },
        someone: "Someone",
        fallback: "Open Bukzora.",
      },
    });
  });

  const cdp = await context.newCDPSession(page);
  const registrationId = new Promise<string>((resolve) =>
    cdp.on("ServiceWorker.workerRegistrationUpdated", (event) => {
      const found = event.registrations.find((registration) => new URL(registration.scopeURL).origin === new URL(page.url()).origin);
      if (found) resolve(found.registrationId);
    }),
  );
  await cdp.send("ServiceWorker.enable");
  const alert = {
    id: "alert-1",
    business: "Ngozi Foods",
    key: "paid",
    values: { number: "S-0042", name: null, summary: "" },
    url: "/app/sales/abc",
  };
  await expect
    .poll(async () => {
      await cdp.send("ServiceWorker.deliverPushMessage", {
        origin: new URL(page.url()).origin,
        registrationId: await registrationId,
        data: JSON.stringify(alert),
      });
      return page.evaluate(async () =>
        (await (await navigator.serviceWorker.ready).getNotifications()).map((shown) => ({
          title: shown.title,
          body: shown.body,
          data: shown.data,
        })),
      );
    })
    .toContainEqual({
      title: "Ngozi Foods",
      body: "S-0042 is paid (Someone). Goods can be given out.",
      data: { url: "/app/sales/abc" },
    });
});
