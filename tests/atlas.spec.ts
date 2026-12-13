import { expect, test as base, type Page } from "@playwright/test";

const audioPath = /\/audio\/[^?]+\.mp3(?:\?|$)/;
const test = base.extend<{ monitor: { allowAudio: boolean } }>({
  monitor: [async ({ page }, use) => {
    const errors: string[] = [];
    const monitor = { allowAudio: false };
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("request", request => {
      const url = new URL(request.url());
      if (/(^|\.)tarka\.rest$/.test(url.hostname) || (!monitor.allowAudio && audioPath.test(url.href))) {
        errors.push(`Unexpected request: ${url.href}`);
      }
    });
    await use(monitor);
    expect(errors).toEqual([]);
  }, { auto: true }],
});

async function checkDistrict(page: Page, name: string, share: string) {
  const slug = name.toLowerCase();
  await expect(page).toHaveURL(`/${slug}`);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.locator("select")).toHaveValue(slug);
  await expect(page.locator(".headline-pct")).toHaveText(share);
  await expect(page.locator(`path[data-district-slug="${slug}"]`)).toHaveAttribute("aria-pressed", "true");
  await checkWidth(page);
}

async function checkWidth(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test("national map loads without overflow or unsolicited audio", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".headline-pct")).toHaveText("50.7%");
  await expect(page.locator("svg path[data-district-slug]")).toHaveCount(77);
  await checkWidth(page);
  const village = page.locator('canvas[data-village-backdrop="true"]');
  await village.scrollIntoViewIfNeeded();
  await expect(village).toBeVisible();
  await expect(village).toHaveAttribute("data-village-ready", "true", { timeout: 15000 });
  const bounds = await village.boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(300);
  expect(bounds?.height).toBeGreaterThanOrEqual(200);
  await checkVillagePixels(page);
  await checkWidth(page);
  const fontBytes = await page.evaluate(() => (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
    .filter(entry => new URL(entry.name).pathname.startsWith("/fonts/"))
    .reduce((sum, entry) => sum + entry.encodedBodySize, 0));
  expect(fontBytes).toBeGreaterThan(0);
  expect(fontBytes).toBeLessThanOrEqual(90 * 1024);
});

async function checkVillagePixels(page: Page) {
  const shades = await page.locator("canvas.village").evaluate(canvas => {
    const sample = document.createElement("canvas");
    const context = sample.getContext("2d")!;
    context.drawImage(canvas as HTMLCanvasElement, 0, 0, 64, 32);
    return new Set(new Uint32Array(context.getImageData(0, 0, 64, 32).data.buffer)).size;
  });
  expect(shades).toBeGreaterThan(64);
}

test("village paints without WebGL", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(original, canvas, args) {
        return args[0] === "webgl2" ? null : Reflect.apply(original, canvas, args);
      },
    });
  });
  await page.goto("/");
  const village = page.locator("canvas.village");
  await village.scrollIntoViewIfNeeded();
  await expect(village).toHaveAttribute("data-village-renderer", "2d");
  await checkVillagePixels(page);
});

test("map and district picker stay synchronized", async ({ page }) => {
  await page.goto("/");
  await page.locator('path[data-district-slug="saptari"]').click();
  await checkDistrict(page, "Saptari", "3.4%");
  await page.locator("select").selectOption("jajarkot");
  await checkDistrict(page, "Jajarkot", "98.7%");
});

test("deep link includes server markup and survives history navigation", async ({ page }) => {
  const response = await page.goto("/siraha");
  expect(await response!.text()).toContain("Mother tongues of Siraha");
  await checkDistrict(page, "Siraha", "3.6%");
  await page.locator("select").selectOption("jajarkot");
  await checkDistrict(page, "Jajarkot", "98.7%");
  await page.goBack();
  await checkDistrict(page, "Siraha", "3.6%");
  await page.goForward();
  await checkDistrict(page, "Jajarkot", "98.7%");
});

test("global open models increase national coverage", async ({ page }) => {
  await page.goto("/");
  const headline = page.locator(".headline-pct");
  await page.getByRole("button", { name: "Global Open" }).click();
  await expect.poll(async () => parseFloat(await headline.innerText())).toBeGreaterThan(50.7);
  await expect(page.locator('a[href="https://huggingface.co/facebook/mms-tts-taj"]').first()).toBeVisible();
  await page.getByRole("button", { name: "Nepali Labs" }).click();
  await expect(headline).toHaveText("50.7%");
});

test("Enter selects a focused district", async ({ page }) => {
  await page.goto("/");
  const path = page.locator('path[data-district-slug="siraha"]');
  await path.focus();
  await expect(path).toBeFocused();
  await page.keyboard.press("Enter");
  await checkDistrict(page, "Siraha", "3.6%");
});

test("audio loads only after play and stops on district switch", async ({ page, monitor }) => {
  await page.goto("/");
  const play = page.locator("button.play").first();
  test.skip(!(await play.count()), "No playable sample in the registry");
  const response = page.waitForResponse(audioPath);
  monitor.allowAudio = true;
  await play.click();
  expect((await response).status()).toBe(200);
  await expect(page.locator("button.is-playing")).toHaveCount(1);
  await page.locator("select").selectOption("siraha");
  await expect(page.locator("button.is-playing")).toHaveCount(0);
});

test("mother tongues precede verified voices, models popup opens in place, and silent languages open prefilled PR builder", async ({ page }) => {
  await page.goto("/");

  // 1. Mother tongues section sits directly below the map, before Verified voices
  const detailBox = await page.locator("section.detail-room").boundingBox();
  const voicesBox = await page.locator("section.voices").boundingBox();
  expect(detailBox).not.toBeNull();
  expect(voicesBox).not.toBeNull();
  expect(detailBox!.y).toBeLessThan(voicesBox!.y);

  // 2. Filter guide explains Nepali Labs vs Global Open
  await page.locator("button.filter-help").click();
  await expect(page.locator("#filter-popover")).toBeVisible();
  await expect(page.locator("#filter-popover")).toContainText("Nepali Labs");
  await expect(page.locator("#filter-popover")).toContainText("Global Open");
  await page.keyboard.press("Escape");
  await expect(page.locator("#filter-popover")).toHaveCount(0);

  // 3. Clicking 'No voice yet' on Tamang opens prefilled PR modal with modelUrl + census ID
  const tamangBtn = page.getByRole("button", { name: /No voice yet for Tamang/i });
  await tamangBtn.click();
  const prDialog = page.getByRole("dialog", { name: /Tamang/i });
  await expect(prDialog).toBeVisible();
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"name": "Tamang TTS"');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"modelUrl":');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"status": "verified"');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"censusLanguageIds": [');
  await prDialog.locator('input[type="url"]').first().fill("https://huggingface.co/nepal-ai/tamang-v1");
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"modelUrl": "https://huggingface.co/nepal-ai/tamang-v1"');
  await checkWidth(page);
  await page.keyboard.press("Escape");
  await expect(prDialog).toHaveCount(0);

  // 4. Clicking 'All 4 models' in Verified voices opens an in-place modal dialog
  await page.locator("section.voices").scrollIntoViewIfNeeded();
  await page.locator("section.voices button.voice-all").first().click();
  const modelsDialog = page.getByRole("dialog", { name: /Nepali/i });
  await expect(modelsDialog).toBeVisible();
  await expect(modelsDialog.locator(".model-row")).toHaveCount(4);
  await checkWidth(page);
  await page.keyboard.press("Escape");
  await expect(modelsDialog).toHaveCount(0);

  // 5. Verified voices shows max 6 cards per page; right arrow reveals next 6 and unlocks left arrow
  await expect(page.locator("section.voices .pager-btn")).toHaveCount(0);
  await page.getByRole("button", { name: "Global Open" }).click();
  await page.locator("section.voices").scrollIntoViewIfNeeded();
  await expect(page.locator("section.voices .pager-prev")).toHaveCount(0);
  await expect(page.locator("section.voices .pager-next")).toBeVisible();
  await expect(page.locator("section.voices .voices-range")).toHaveText("1–6 of 14");
  await page.locator("section.voices .pager-next").click();
  await expect(page.locator("section.voices .pager-prev")).toBeVisible();
  await expect(page.locator("section.voices .voices-range")).toHaveText("7–12 of 14");
  await page.locator("section.voices .pager-next").click();
  await expect(page.locator("section.voices .pager-next")).toHaveCount(0);
  await expect(page.locator("section.voices .voices-range")).toHaveText("13–14 of 14");
  await page.locator("section.voices .pager-prev").click();
  await expect(page.locator("section.voices .voices-range")).toHaveText("7–12 of 14");
  await checkWidth(page);
});
