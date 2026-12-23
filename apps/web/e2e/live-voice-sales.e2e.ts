import { expect, test, type Page } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// Live voice sales (ADR-121): words shown as they are said, Next sale between customers, Pause and Resume, then each
// sale checked and confirmed on its own. The browser's speech service is replaced by a script the test speaks through.

test.use({ viewport: { width: 360, height: 780 } });

/** A stand-in for the browser's speech-to-text: `window.__say(words, final)` speaks; it ends like Chrome does. */
async function scriptedSpeech(page: Page) {
  await page.addInitScript(() => {
    type Listener = { onresult: ((event: unknown) => void) | null; onend: (() => void) | null; onerror: ((event: unknown) => void) | null };
    const state = { current: null as Listener | null, starts: 0, results: [] as { transcript: string; isFinal: boolean }[] };
    class FakeRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((event: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      start() {
        state.current = this;
        state.starts += 1;
        state.results = [];
        (window as unknown as { __lang: string }).__lang = this.lang;
      }
      stop() {
        // Like Chrome: words still being worked out become final, then it ends.
        const pending = state.results.findIndex((result) => !result.isFinal);
        if (pending >= 0) {
          state.results[pending]!.isFinal = true;
          this.emit(pending);
        }
        this.end();
      }
      abort() {
        this.end();
      }
      end() {
        if (state.current === this) state.current = null;
        window.setTimeout(() => this.onend?.(), 10);
      }
      emit(from: number) {
        const results = state.results.map((result) => Object.assign([{ transcript: result.transcript }], { isFinal: result.isFinal }));
        this.onresult?.({ resultIndex: from, results });
      }
    }
    Object.assign(window, {
      SpeechRecognition: FakeRecognition,
      webkitSpeechRecognition: FakeRecognition,
      __listening: () => state.current !== null,
      __starts: () => state.starts,
      __say: (words: string, final: boolean) => {
        const current = state.current as unknown as FakeRecognition | null;
        if (!current) throw new Error("Not listening");
        const pending = state.results.findIndex((result) => !result.isFinal);
        const at = pending >= 0 ? pending : state.results.length;
        state.results[at] = { transcript: words, isFinal: final };
        current.emit(at);
      },
      // The browser stopping by itself after a silence.
      __silence: () => (state.current as unknown as FakeRecognition | null)?.end(),
    });
  });
}

const say = (page: Page, words: string, final = true) => page.evaluate(([text, done]) => (window as unknown as { __say: (w: string, f: boolean) => void }).__say(text as string, done as boolean), [words, final] as const);

test("a busy shop says three sales one after another, sees the words, pauses, joins two, and confirms each", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { email, headers } = await shop(request);
  for (const product of [
    { name: "Sunrise Bread", baseUnit: "loaf", priceMinor: "150000", openingQuantity: "40", openingCostMinor: "4000000" },
    { name: "KK Pure Water", baseUnit: "pack", priceMinor: "70000", openingQuantity: "30", openingCostMinor: "1500000" },
  ]) {
    expect((await request.post("/api/v1/products", { headers, data: product })).ok()).toBeTruthy();
  }
  await scriptedSpeech(page);
  await signIn(page, email);
  await page.goto("/app/sales/new");
  await page.getByTestId("say-sale").click();
  await page.getByTestId("voice-live-start").click();
  await expect(page.getByTestId("voice-live-state")).toHaveText("Listening… speak now.");
  expect(await page.evaluate(() => (window as unknown as { __lang: string }).__lang)).toBe("en-NG");

  // The words show while they are still being worked out, then the sale reads as it is said.
  await say(page, "sunrise bread 2", false);
  await expect(page.getByTestId("voice-live-words").first()).toHaveText("sunrise bread 2");
  await say(page, "sunrise bread 2 loaves 3k cash");
  const first = page.getByTestId("voice-live-sale").first();
  await expect(first.getByTestId("voice-live-lines")).toContainText("Sunrise Bread");
  await expect(first.getByTestId("voice-live-total")).toHaveText("₦3,000.00");

  // A silence: the browser stops by itself, and listening starts again.
  const starts = await page.evaluate(() => (window as unknown as { __starts: () => number }).__starts());
  await page.evaluate(() => (window as unknown as { __silence: () => void }).__silence());
  await expect.poll(() => page.evaluate(() => (window as unknown as { __starts: () => number }).__starts())).toBe(starts + 1);

  await page.getByTestId("voice-live-next").click();
  await say(page, "a pack of kk pure water 700 cash");
  await expect(page.getByTestId("voice-live-sale").nth(1).getByTestId("voice-live-total")).toHaveText("₦700.00");

  // Busy: pause, then carry on with the next customer.
  await page.getByTestId("voice-live-pause").click();
  await expect(page.getByTestId("voice-live-state")).toHaveText("Paused. Tap Resume to carry on.");
  expect(await page.evaluate(() => (window as unknown as { __listening: () => boolean }).__listening())).toBe(false);
  await page.getByTestId("voice-live-resume").click();
  await expect(page.getByTestId("voice-live-state")).toHaveText("Listening… speak now.");
  await page.getByTestId("voice-live-next").click();
  await say(page, "2 packs of kk pure water 1400 cash");
  await expect(page.getByTestId("voice-live-sale")).toHaveCount(3);
  // The same customer came back: the third sale joins the second.
  await page.getByTestId("voice-live-sale").nth(2).getByTestId("voice-live-join").click();
  await expect(page.getByTestId("voice-live-sale")).toHaveCount(2);
  await expect(page.getByTestId("voice-live-sale").nth(1).getByTestId("voice-live-total")).toHaveText("₦2,100.00");

  await page.getByTestId("voice-live-stop").click();
  // Nothing is saved until each sale is checked and confirmed.
  expect(((await (await request.get("/api/v1/sales", { headers })).json()).data.items as unknown[]).length).toBe(0);
  await expect(page.getByTestId("voice-sale-of")).toHaveText("Sale 1 of 2");
  await expect(page.getByTestId("voice-total")).toContainText("₦3,000.00");
  await page.getByTestId("voice-confirm").click();
  await expect(page.getByTestId("saved-next")).toBeVisible();
  await expect(page.getByTestId("voice-sale-of")).toHaveText("Sale 2 of 2");
  await expect(page.getByTestId("voice-total")).toContainText("₦2,100.00");
  await page.getByTestId("voice-confirm").click();
  await expect(page).toHaveURL(/\/app\/sales\/[0-9a-f-]{36}$/);

  const sales = (await (await request.get("/api/v1/sales", { headers })).json()).data.items as { totalMinor: string }[];
  expect(sales.map((sale) => sale.totalMinor).sort()).toEqual(["210000", "300000"]);
});

test("without live words in the browser, the voice sale offers recording as before", async ({ page, request }) => {
  const { email } = await shop(request);
  await page.addInitScript(() => {
    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
  });
  await signIn(page, email);
  await page.goto("/app/sales/new");
  await page.getByTestId("say-sale").click();
  await expect(page.getByTestId("voice-sale")).toBeVisible();
  await expect(page.getByTestId("voice-live-offer")).toHaveCount(0);
  await expect(page.getByTestId("voice-type-instead")).toBeVisible();
});
