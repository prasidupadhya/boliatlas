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
  await expect(page.locator(".hero-stat-tts .hero-stat-val")).toHaveText(share);
  await expect(page.locator(`path[data-district-slug="${slug}"]`)).toHaveAttribute("aria-pressed", "true");
  await checkWidth(page);
}

async function checkWidth(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test("national map loads without overflow or unsolicited audio", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".headline-pct")).toHaveText("51.0%");
  await expect(page.locator(".hero-stat-tts .hero-stat-val")).toHaveText("51.0%");
  await expect(page.locator(".hero-stat-stt .hero-stat-val")).toHaveText("47.8%");
  await expect(page.locator(".hero-stat-silent .hero-stat-val")).toHaveText("49.0%");
  await expect(page.locator(".hero-stat-tts")).toContainText("8 of 124 languages");
  await expect(page.locator(".hero-stat-stt")).toContainText("3 of 124 languages");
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
  await checkDistrict(page, "Saptari", "3.7%");
  await page.locator("select").selectOption("jajarkot");
  await checkDistrict(page, "Jajarkot", "98.7%");
});

test("deep link includes server markup and survives history navigation", async ({ page }) => {
  const response = await page.goto("/siraha");
  expect(await response!.text()).toContain("Mother tongues of Siraha");
  await checkDistrict(page, "Siraha", "3.9%");
  await page.locator("select").selectOption("jajarkot");
  await checkDistrict(page, "Jajarkot", "98.7%");
  await page.goBack();
  await checkDistrict(page, "Siraha", "3.9%");
  await page.goForward();
  await checkDistrict(page, "Jajarkot", "98.7%");
});

test("global open models increase national coverage", async ({ page }) => {
  await page.goto("/");
  const ttsStat = page.locator(".hero-stat-tts .hero-stat-val");
  await page.getByRole("button", { name: "Global Open" }).click();
  await expect(page.locator(".headline-pct")).toHaveText("85.8%");
  await expect(ttsStat).toHaveText("85.0%");
  await expect(page.locator(".hero-stat-stt .hero-stat-val")).toHaveText("84.2%");
  await expect(page.locator('a[href="https://huggingface.co/facebook/mms-tts-taj"]').first()).toBeVisible();
  await page.getByRole("button", { name: "Nepali Labs" }).click();
  await expect(ttsStat).toHaveText("51.0%");
});

test("Enter selects a focused district", async ({ page }) => {
  await page.goto("/");
  const path = page.locator('path[data-district-slug="siraha"]');
  await path.focus();
  await expect(path).toBeFocused();
  await page.keyboard.press("Enter");
  await checkDistrict(page, "Siraha", "3.9%");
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

  // 2. Filter guide explains Nepali Labs vs Global Open and both modalities
  await page.locator("button.filter-help").click();
  await expect(page.locator("#filter-popover")).toBeVisible();
  await expect(page.locator("#filter-popover")).toContainText("Nepali Labs");
  await expect(page.locator("#filter-popover")).toContainText("Global Open");
  await expect(page.locator("#filter-popover")).toContainText("Text to Speech (TTS)");
  await expect(page.locator("#filter-popover")).toContainText("Speech Recognition (STT)");
  await page.keyboard.press("Escape");
  await expect(page.locator("#filter-popover")).toHaveCount(0);

  // 3. Clicking 'Add TTS' on Tamang opens prefilled PR modal with modelUrl + census ID
  const tamangBtn = page.getByRole("button", { name: /Add TTS for Tamang/i });
  await tamangBtn.click();
  const prDialog = page.getByRole("dialog", { name: /Tamang/i });
  await expect(prDialog).toBeVisible();
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"name": "Tamang TTS"');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"modelUrl":');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"status": "verified"');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"modality": "tts"');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"censusLanguageIds": [');
  await prDialog.locator('input[type="url"]').first().fill("https://huggingface.co/nepal-ai/tamang-v1");
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"modelUrl": "https://huggingface.co/nepal-ai/tamang-v1"');
  await checkWidth(page);
  await page.keyboard.press("Escape");
  await expect(prDialog).toHaveCount(0);

  // 4. Clicking 'All N models' in Verified voices opens an in-place modal dialog
  await page.locator("section.voices").scrollIntoViewIfNeeded();
  const allButton = page.locator(".shelf-tts button.voice-all").first();
  const total = Number((await allButton.innerText()).match(/\d+/)![0]);
  await allButton.click();
  const modelsDialog = page.getByRole("dialog", { name: /Nepali/i });
  await expect(modelsDialog).toBeVisible();
  await expect(modelsDialog.locator(".model-row")).toHaveCount(total);
  await checkWidth(page);
  await page.keyboard.press("Escape");
  await expect(modelsDialog).toHaveCount(0);

  // 5. Each shelf shows max 6 cards per page; right arrow reveals next 6 and unlocks left arrow
  const tts = page.locator(".shelf-tts");
  const stt = page.locator(".shelf-stt");
  await expect(tts.locator(".voices-range")).toHaveText("1–6 of 8");
  await expect(tts.locator(".pager-prev")).toHaveCount(0);
  await expect(stt.locator(".pager-btn")).toHaveCount(0);
  await page.getByRole("button", { name: "Global Open" }).click();
  await page.locator("section.voices").scrollIntoViewIfNeeded();
  await expect(tts.locator(".pager-prev")).toHaveCount(0);
  await expect(tts.locator(".pager-next")).toBeVisible();
  await expect(tts.locator(".voices-range")).toHaveText("1–6 of 24");
  await tts.locator(".pager-next").click();
  await expect(tts.locator(".pager-prev")).toBeVisible();
  await expect(tts.locator(".voices-range")).toHaveText("7–12 of 24");
  await tts.locator(".pager-next").click();
  await expect(tts.locator(".voices-range")).toHaveText("13–18 of 24");
  await page.waitForTimeout(240);
  const prevXMid = Math.round((await tts.locator(".pager-prev").boundingBox())!.x);
  await tts.locator(".pager-next").click();
  await expect(tts.locator(".voices-range")).toHaveText("19–24 of 24");
  await expect(tts.locator(".pager-next")).toHaveCount(0);
  expect(Math.round((await tts.locator(".pager-prev").boundingBox())!.x)).toBe(prevXMid);
  await tts.locator(".pager-prev").click();
  await tts.locator(".pager-prev").click();
  await tts.locator(".pager-prev").click();
  await expect(tts.locator(".voices-range")).toHaveText("1–6 of 24");
  await expect(tts.locator(".pager-prev")).toHaveCount(0);
  await expect(stt.locator(".pager-prev")).toHaveCount(0);
  await expect(stt.locator(".voices-range")).toHaveText("1–6 of 27");
  await stt.locator(".pager-next").click();
  await expect(stt.locator(".pager-prev")).toBeVisible();
  await expect(stt.locator(".voices-range")).toHaveText("7–12 of 27");
  await expect(tts.locator(".voices-range")).toHaveText("1–6 of 24");
  await checkWidth(page);
});

const rgb = (page: Page, slug: string) =>
  page.locator(`path[data-district-slug="${slug}"]`).evaluate(el => getComputedStyle(el).fill.match(/\d+/g)!.map(Number) as [number, number, number]);

test("map modality switcher recolors districts and legend", async ({ page }) => {
  await page.goto("/");
  const modes = page.locator(".mode-switch");
  await expect(modes.getByRole("button", { name: "Both" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".legend-both .key")).toHaveText(["Silent", "TTS ahead", "STT ahead", "Both covered"]);
  const legendHeight = (await page.locator(".map-foot").boundingBox())!.height;

  // Panchthar: TTS 80.4% vs STT 30.0% leans crimson in Both mode.
  await expect.poll(async () => { const [r, , b] = await rgb(page, "panchthar"); return r - b; }).toBeGreaterThan(60);
  await expect(page.locator('path[data-district-slug="panchthar"]')).toHaveAttribute("aria-label", "Panchthar: TTS 80.4% · STT 30.0% covered");

  await modes.getByRole("button", { name: "TTS" }).click();
  await expect(page.locator(".legend-both")).toHaveCount(0);
  await expect(page.locator(".legend-ramp .chip")).toHaveCount(10);
  await expect(page.locator(".legend-ramp .chip").last()).toHaveCSS("background-color", "rgb(200, 16, 46)");
  await expect(page.locator(".headline-pct")).toHaveText("51.0%");
  await expect(page.locator(".hero-stat-tts")).toHaveAttribute("aria-pressed", "true");
  expect((await page.locator(".map-foot").boundingBox())!.height).toBe(legendHeight);

  await modes.getByRole("button", { name: "STT" }).click();
  await expect(page.locator(".legend-ramp .chip").last()).toHaveCSS("background-color", "rgb(0, 56, 147)");
  await expect(page.locator(".headline-pct")).toHaveText("47.8%");
  await expect(page.locator(".hero-stat-stt")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => { const [r, , b] = await rgb(page, "panchthar"); return b - r; }).toBeGreaterThan(20);
  expect((await page.locator(".map-foot").boundingBox())!.height).toBe(legendHeight);

  // Global Open: Mahottari (STT 96.3% vs TTS 85.4%) leans blue in Both mode.
  await modes.getByRole("button", { name: "Both" }).click();
  await page.getByRole("button", { name: "Global Open" }).click();
  await expect.poll(async () => { const [r, , b] = await rgb(page, "mahottari"); return b - r; }).toBeGreaterThan(40);
  await checkWidth(page);
});

test("hero keeps its height and alignment across modality and filter switches", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  const hero = page.locator("section.hero");
  const claim = page.locator(".claim-rest");
  const height = (await hero.boundingBox())!.height;
  const claimX = (await claim.boundingBox())!.x;
  for (const name of ["TTS", "STT", "Both"]) {
    await page.locator(".mode-switch").getByRole("button", { name }).click();
    for (const filter of ["Global Open", "Nepali Labs"]) {
      await page.getByRole("button", { name: filter }).click();
      await page.waitForTimeout(50);
      expect((await hero.boundingBox())!.height).toBe(height);
      expect((await claim.boundingBox())!.x).toBe(claimX);
    }
  }
});

test("map tooltip shows both modalities on hover", async ({ page, isMobile }) => {
  test.skip(isMobile, "Hover tooltip is a pointer affordance");
  await page.goto("/");
  await page.locator('path[data-district-slug="panchthar"]').hover();
  const tip = page.locator(".tooltip");
  await expect(tip.locator(".tip-row")).toHaveCount(2);
  await expect(tip.locator(".tip-row").first()).toContainText("80.4%");
  await expect(tip.locator(".tip-row").last()).toContainText("30.0%");
  await page.locator(".mode-switch").getByRole("button", { name: "STT" }).click();
  await page.locator('path[data-district-slug="panchthar"]').hover();
  await expect(tip.locator(".tip-row")).toHaveCount(0);
  await expect(tip.locator(".tip-head")).toContainText("30.0%");
  await expect(tip).toContainText("Speech Recognition");
});

test("language rows switch between TTS and STT independently and prefill modality", async ({ page }) => {
  await page.goto("/");
  const limbu = page.locator("li.lang", { has: page.getByText("Limbu", { exact: true }) });
  const nepali = page.locator("li.lang", { has: page.getByText("Nepali", { exact: true }) });
  await expect(limbu).toHaveAttribute("data-tab", "tts");
  await expect(limbu.getByRole("link", { name: /model page/ })).toBeVisible();
  await limbu.scrollIntoViewIfNeeded();
  const rowBox = () => limbu.evaluate(el => { const r = el.getBoundingClientRect(); return [(el as HTMLElement).offsetTop, r.height]; });
  const before = await rowBox();

  await limbu.getByRole("button", { name: "Limbu Speech Recognition (missing)" }).click();
  await expect(limbu).toHaveAttribute("data-tab", "stt");
  await expect(limbu.getByRole("button", { name: /Add STT for Limbu/ })).toBeVisible();
  await expect(nepali).toHaveAttribute("data-tab", "tts");
  expect(await rowBox()).toEqual(before);

  // Table scrolls in place instead of expanding with a Show all button.
  await expect(page.locator("button.show-all")).toHaveCount(0);
  const scrollMetrics = await page.locator(".lang-scroll").evaluate(el => ({
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight,
    rows: el.querySelectorAll("li.lang").length,
  }));
  expect(scrollMetrics.rows).toBe(111);
  expect(scrollMetrics.scrollHeight).toBeGreaterThan(scrollMetrics.clientHeight * 3);

  await nepali.getByRole("button", { name: "Nepali Speech Recognition (verified)" }).click();
  await expect(nepali.getByRole("link", { name: "Shrota Tiny v9 live demo (opens in new tab)" })).toHaveAttribute("href", "https://nikithamal.github.io/asr/");
  await expect(nepali.locator(".row-more .num")).toHaveText("9");

  // The map's modality resets every row to its default tab.
  await page.locator(".mode-switch").getByRole("button", { name: "STT" }).click();
  await expect(page.locator("li.lang[data-tab=tts]")).toHaveCount(0);

  await limbu.getByRole("button", { name: /Add STT for Limbu/ }).click();
  const dialog = page.getByRole("dialog", { name: /Limbu/ });
  const snippet = dialog.locator("pre.modal-snippet");
  await expect(dialog.locator('select[name="modality"]')).toHaveValue("stt");
  await expect(snippet).toContainText('"modality": "stt"');
  await expect(snippet).toContainText('"name": "Limbu ASR"');
  await expect(snippet).toContainText("/limbu-asr");
  await dialog.locator('select[name="modality"]').selectOption("tts");
  await expect(snippet).toContainText('"modality": "tts"');
  await expect(snippet).toContainText('"name": "Limbu TTS"');
  await expect(snippet).toContainText("/limbu-tts");
  await checkWidth(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("dark room presents TTS and STT shelves with a modality-switching models dialog", async ({ page }) => {
  await page.goto("/");
  const room = page.locator("section.room-ink.voices");
  await room.scrollIntoViewIfNeeded();
  await expect(room.getByRole("heading", { name: "Text to Speech (TTS)" })).toBeVisible();
  await expect(room.getByRole("heading", { name: "Speech Recognition (STT)" })).toBeVisible();
  const stt = room.locator(".shelf-stt");
  await expect(stt.locator(".shelf-meta")).toContainText("3 languages · 10 models · spoken by 47.8% of Nepal");
  const nepali = stt.locator("li.voice").first();
  await expect(nepali).toContainText("Shrota Tiny v9");
  await expect(nepali.locator('a[href="https://nikithamal.github.io/asr/"]')).toHaveText("Live demo");
  await expect(stt.locator("li.voice", { hasText: "Nepal Bhasa" })).toContainText("Newa & Nepali ASR");

  await nepali.getByRole("button", { name: "All 9 models" }).click();
  const dialog = page.getByRole("dialog", { name: /Nepali/ });
  await expect(dialog.getByRole("button", { name: "STT (9)" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator(".model-row")).toHaveCount(9);
  await expect(dialog.locator(".model-row").first()).toContainText("Shrota Tiny v9");
  await dialog.getByRole("button", { name: "TTS (9)" }).click();
  await expect(dialog.getByRole("button", { name: "TTS (9)" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator(".model-row").first()).toContainText("Sakhiya");
  await checkWidth(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("scroll-top arrow appears only at sources and resets the URL", async ({ page }) => {
  await page.goto("/siraha");
  const arrow = page.locator(".scroll-top");
  await expect(arrow).not.toHaveClass(/is-visible/);
  await page.locator("#sources").scrollIntoViewIfNeeded();
  await expect(arrow).toHaveClass(/is-visible/);
  await expect(page.getByRole("button", { name: /Back to top/ })).toHaveCount(0);
  await arrow.click();
  await expect(page).toHaveURL("/");
  await expect(page).toHaveTitle("BoliAtlas — Nepal's Voice Atlas");
});

test("reloading a district route and clicking the BoliAtlas header resets URL, title, canonical, and page copy", async ({ page }) => {
  await page.goto("/");
  await page.locator('path[data-district-slug="kathmandu"]').click();
  await expect(page).toHaveURL("/kathmandu");
  await expect(page).toHaveTitle("Kathmandu — 78.9% covered · BoliAtlas");

  await page.reload();
  await expect(page).toHaveTitle("Kathmandu — 78.9% covered · BoliAtlas");
  await expect(page.locator(".ledger-block h2")).toHaveText("Mother tongues of Kathmandu");

  await page.locator("a.wordmark").click();
  await expect(page).toHaveURL("/");
  await expect(page).toHaveTitle("BoliAtlas — Nepal's Voice Atlas");
  await expect(page.locator("h1")).toContainText("51.0% of Nepal");
  await expect(page.locator(".scope-name")).toHaveText("All Nepal");
  await expect(page.locator(".ledger-block h2")).toHaveText("Mother tongues of Nepal");
  await expect(page.locator(".rail h2").first()).toHaveText("Most silent districts");
  expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toMatch(/\/$/);
});
