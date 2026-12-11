import { expect, test } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// ADR-098: the owner suspends, switches back on and removes staff from the Staff page, whether they joined by
// invitation or sign in with a PIN on the shop phone. A suspended person is told why they cannot sign in.

const password = "LocalOnly!Passw0rd";
test.use({ viewport: { width: 390, height: 844 } });

test("the owner suspends, switches back on and removes staff, and a suspended person is told why", async ({ page, request, browser }) => {
  test.setTimeout(120_000);
  const owner = await shop(request);
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const adaEmail = `ada.${suffix}@bizora.test`;
  const invited = await request.post("/api/v1/invitations", { headers: owner.headers, data: { email: adaEmail, role: "CASHIER" } });
  expect(invited.ok()).toBeTruthy();
  const accepted = await request.post("/api/v1/invitations/accept", { data: { token: (await invited.json()).data.invitation.token, displayName: "Ada Cashier", password } });
  expect(accepted.ok()).toBeTruthy();
  expect((await request.post("/api/v1/staff", { headers: owner.headers, data: { displayName: "Emeka Pin", role: "SALES", pin: "7395" } })).ok()).toBeTruthy();

  await signIn(page, owner.email);
  await page.goto("/app/staff");
  const ada = page.getByTestId("staff-person").filter({ hasText: "Ada Cashier" });
  await expect(ada).toBeVisible();

  // Suspend asks first, says what happens, and takes a reason.
  await ada.getByTestId("staff-suspend").click();
  const ask = page.getByRole("dialog", { name: "Suspend Ada Cashier?" });
  await expect(ask).toContainText("can't sign in until you switch them back on");
  await ask.getByLabel("Why? (optional)").fill("On leave until January");
  await ask.getByTestId("staff-suspend-confirm").click();
  await expect(page.getByText("Ada Cashier is suspended and can't sign in.")).toBeVisible();
  await expect(ada.getByTestId("staff-suspended")).toHaveText("Suspended");

  // Ada tries to sign in on her own phone.
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await phone.goto("/login");
  await phone.getByLabel("Email").fill(adaEmail);
  await phone.getByLabel("Password").fill(password);
  await phone.getByRole("button", { name: "Sign in" }).click();
  await expect(phone.getByText("Your access to this business is suspended. Ask the owner to switch you back on.")).toBeVisible();

  await ada.getByTestId("staff-reactivate").click();
  await expect(page.getByText("Ada Cashier can sign in again.")).toBeVisible();
  await expect(ada.getByTestId("staff-suspended")).toHaveCount(0);

  // Remove: she leaves the list; her records stay.
  await ada.getByTestId("staff-remove").click();
  const remove = page.getByRole("dialog", { name: "Remove Ada Cashier?" });
  await expect(remove).toContainText("To bring them back, invite them again.");
  await remove.getByTestId("staff-remove-confirm").click();
  await expect(page.getByText("Ada Cashier was removed. Their records stay.")).toBeVisible();
  await expect(page.getByTestId("staff-person").filter({ hasText: "Ada Cashier" })).toHaveCount(0);

  // PIN staff the same way.
  const emeka = page.getByTestId("staff-person").filter({ hasText: "Emeka Pin" });
  await emeka.getByTestId("staff-remove").click();
  const removePin = page.getByRole("dialog", { name: "Remove Emeka Pin?" });
  await expect(removePin).toContainText("come off every shop phone");
  await removePin.getByTestId("staff-remove-confirm").click();
  await expect(page.getByTestId("staff-person").filter({ hasText: "Emeka Pin" })).toHaveCount(0);
});
