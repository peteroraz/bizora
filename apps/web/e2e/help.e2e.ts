import { expect, test } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// ADR-085: a trader reports a problem from the account menu and sees it in Help.
test("a trader reports a problem from the account menu and sees it listed", async ({ page, request }) => {
  const owner = await shop(request);
  await signIn(page, owner.email);
  await page.goto("/app/stock");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Help: ask Zora or report a problem" }).click();
  await expect(page).toHaveURL(/\/app\/help\?from=%2Fapp%2Fstock$/);
  await expect(page.getByRole("heading", { name: "Help" })).toBeVisible();

  const send = page.getByRole("button", { name: "Send to Bukzora support" });
  await expect(send).toBeDisabled();
  await page.getByRole("radio", { name: "An idea" }).click();
  await page.getByLabel("What would help you?").fill("Let me print a price list for the shelf.");
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/v1/support/reports") && response.request().method() === "POST");
  await send.click();
  expect((await saved).status()).toBe(201);
  const report = page.getByTestId("help-report").first();
  await expect(report).toContainText("Let me print a price list for the shelf.");
  await expect(report).toContainText("Received");
});

// ADR-096: Basic Zora answers from the help articles, on the phone, and hands what it can't answer to support.
test("Zora answers how to do something, opens the screen, and passes an unanswered question to support", async ({ page, request }) => {
  const owner = await shop(request);
  await signIn(page, owner.email);
  await page.goto("/app/help?from=%2Fapp%2Fmoney");
  const zora = page.getByTestId("zora");
  await expect(zora.getByRole("heading", { name: "Ask Zora" })).toBeVisible();
  await expect(zora).toContainText("I'm Zora. Ask me how to do anything in Bukzora");

  const question = zora.getByLabel("Your question for Zora");
  await question.fill("where do i record shop rent");
  const asked = page.waitForResponse((response) => response.url().endsWith("/api/v1/zora/questions") && response.request().method() === "POST");
  await zora.getByRole("button", { name: "Ask", exact: true }).click();
  const recorded = await asked;
  expect(recorded.status()).toBe(201);
  expect(recorded.request().postDataJSON()).toMatchObject({ question: "where do i record shop rent", articleId: "money-expenses", page: "/app/money" });

  const answer = zora.getByTestId("zora-answer").last();
  await expect(answer.getByRole("heading", { name: "Record and approve expenses" })).toBeVisible();
  await expect(answer).toContainText("Record an expense");
  // ADR-099: the plain answer first, and the full guide on Bukzora's website.
  await expect(answer.getByTestId("zora-short")).toContainText("In short: In Money, tap Record an expense");
  await expect(answer.getByTestId("zora-full-guide")).toHaveAttribute("href", "/guide/money-expenses");
  const feedback = page.waitForResponse((response) => /\/api\/v1\/zora\/questions\/[^/]+\/feedback$/.test(response.url()));
  await answer.getByRole("button", { name: "Yes" }).click();
  expect((await feedback).status()).toBe(200);
  await expect(answer).toContainText("Thank you.");
  await answer.getByRole("link", { name: "Open this screen" }).click();
  await expect(page).toHaveURL(/\/app\/money\/expenses$/);

  await page.goto("/app/help");
  await page.getByTestId("zora").getByLabel("Your question for Zora").fill("what is the dollar rate today");
  await page.getByTestId("zora").getByRole("button", { name: "Ask", exact: true }).click();
  const missed = page.getByTestId("zora-answer").last();
  await expect(missed).toContainText(/couldn't find an answer|not sure I understood/);
  await missed.getByRole("button", { name: "Tell Bukzora support" }).click();
  await expect(page.getByTestId("help-message")).toHaveValue(/I asked Zora: "what is the dollar rate today"/);
  await expect(page.getByTestId("help-message")).toBeFocused();
});

// ADR-099: every guide and the user manual are public pages, the same text Zora answers from.
test("anyone can read the guides, search them, open one, and open the user manual", async ({ page }) => {
  await page.goto("/guide");
  await expect(page.getByRole("heading", { name: "Bukzora guides" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Getting started" })).toBeVisible();
  await page.getByLabel("Search the guides").fill("customer wan pay next week");
  await expect(page.getByTestId("guide-hits")).toContainText("Sell on credit and set credit limits");
  await page.getByTestId("guide-hits").getByRole("link", { name: /Sell on credit/ }).click();

  await expect(page).toHaveURL(/\/guide\/customers-sell-on-credit$/);
  await expect(page.getByRole("heading", { level: 1, name: "Sell on credit and set credit limits" })).toBeVisible();
  await expect(page.getByTestId("guide-short")).toContainText("First approve the customer for credit");
  await expect(page.getByTestId("guide-open")).toHaveAttribute("href", /^\/app\//);
  await expect(page).toHaveTitle(/Sell on credit and set credit limits · Bukzora guide/);

  await page.goto("/guide/manual");
  await expect(page.getByRole("heading", { level: 1, name: "Bukzora user manual" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Contents" })).toContainText("Your first week with Bukzora");
  await expect(page.getByTestId("print-manual")).toHaveText("Print or save as PDF");
  expect(await page.locator("article").count()).toBeGreaterThan(55);

  expect((await page.request.get("/guide/not-a-guide")).status()).toBe(404);
});
