import { expect, request, test } from "@playwright/test";

test("registers, finishes setup, toggles theme, and chooses a workspace", async ({ page }) => {
  const email = `alice.${Date.now()}@bizora.test`;
  const password = "LocalOnly!Passw0rd";
  const organization = `Adeyemi ${Date.now()}`;

  await page.goto("/register");
  await page.getByLabel("Your name").fill("Alice Adeyemi");
  await page.getByLabel("Business name").fill(organization);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  const registrationCountry = page.getByRole("combobox", { name: "Country" });
  await registrationCountry.click();
  await registrationCountry.fill("Kenya");
  await page.getByRole("option", { name: "Kenya", exact: true }).click();
  // The Terms of use must be accepted to sign up (ADR-039).
  await page.getByRole("button", { name: "Create your business" }).click();
  await expect(page).toHaveURL(/\/register$/);
  await expect(page.getByRole("link", { name: "Terms of use" })).toHaveAttribute("href", "/terms");
  await page.getByRole("checkbox", { name: /I agree to the Terms of use/ }).check();
  await page.getByRole("button", { name: "Create your business" }).click();
  await expect(page.getByRole("heading", { name: "What kind of business do you run?" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Where do you trade?" })).toBeVisible();

  const country = page.getByRole("combobox", { name: "Country" });
  await country.click();
  await country.fill("Nigeria");
  await page.getByRole("option", { name: "Nigeria" }).click();
  await page.getByRole("button", { name: "+ Street and postal code" }).click();
  await page.getByLabel("Street").fill("12 Broad Street");
  await page.getByLabel("City").fill("Lagos");
  const state = page.getByRole("combobox", { name: "State" });
  await state.click();
  await state.fill("Lagos");
  await page.getByRole("option", { name: "Lagos", exact: true }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Which money do you take?" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "How many people work with you?" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "How many shops do you have?" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page.getByRole("heading", { name: /Welcome, Alice Adeyemi/ })).toBeVisible();

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: /^Dark/ }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);

  await expect(page.getByText("Verify your email to finish securing this account.")).toBeVisible();
  await page.goto("/app/settings?tab=security");
  await expect(page.getByRole("heading", { name: "Sign-in methods" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Where you're signed in" })).toBeVisible();
  await expect(page.getByText("Password: Set")).toBeVisible();

  // Sign-in options come with the page (7f), so the login page makes no call of its own for them.
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Bukzora" })).toBeVisible();
  await expect(page.getByText("Continue with Google")).toHaveCount(0);
  await expect(page.getByText("Continue with Microsoft")).toHaveCount(0);
  await page.getByRole("link", { name: "Forgot password" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  const sendReset = page.getByRole("button", { name: "Send reset link" });
  await expect(sendReset).toBeEnabled();
  await page.getByLabel("Email").fill(email);
  await sendReset.click();
  await expect(page.getByText("If an account exists for that email, a reset link is on its way.")).toBeVisible();
  await page.goto("/login");

  const bob = await request.newContext({ baseURL: "http://localhost:3000" });
  const registered = await bob.post("/api/v1/auth/register", {
    data: { acceptTerms: true,
      email: `bob.${Date.now()}@bizora.test`,
      password,
      displayName: "Bob Adeyemi",
      organizationName: "Second Studio",
      countryCode: "GB",
      baseCurrencyCode: "GBP",
      timezone: "Europe/London",
    },
  });
  expect(registered.ok()).toBeTruthy();
  const invited = await bob.post("/api/v1/invitations", { data: { email, role: "EMPLOYEE" } });
  expect(invited.ok()).toBeTruthy();
  const token = (await invited.json()).data.invitation.token as string;
  const accepted = await bob.post("/api/v1/invitations/accept", { data: { token, displayName: "Alice Adeyemi" } });
  expect(accepted.ok()).toBeTruthy();
  await bob.dispose();

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Choose a business" })).toBeVisible();
  await page.getByRole("button", { name: new RegExp(organization) }).click();
  await expect(page.getByRole("heading", { name: /Welcome, Alice Adeyemi/ })).toBeVisible();
});
