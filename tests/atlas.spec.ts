import { expect, test as base, type Page } from "@playwright/test";
import credits from "../data/credits.json" with { type: "json" };
import keyboardData from "../data/keyboards.json" with { type: "json" };
import models from "../data/models.json" with { type: "json" };
import { formatDay, latestCheck } from "../src/site.js";

const updated = latestCheck(models as unknown as Parameters<typeof latestCheck>[0]);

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
  await expect(page.locator(".headline-pct")).toHaveText("78.2%");
  await expect(page.locator(".hero-stat-tts .hero-stat-val")).toHaveText("78.2%");
  await expect(page.locator(".hero-stat-stt .hero-stat-val")).toHaveText("77.9%");
  await expect(page.locator(".hero-stat-silent .hero-stat-val")).toHaveText("21.8%");
  await expect(page.locator(".hero-stat-tts")).toContainText("35 of 124 languages");
  await expect(page.locator(".hero-stat-stt")).toContainText("34 of 124 languages");
  await expect(page.locator(".colophon time")).toHaveText(formatDay(updated));
  await expect(page.locator(".colophon time")).toHaveAttribute("datetime", updated);
  await expect(page.locator("svg path[data-district-slug]")).toHaveCount(77);
  await checkWidth(page);
  const homeland = page.locator(".homeland");
  await homeland.scrollIntoViewIfNeeded();
  await expect(homeland).toHaveAttribute("data-ready", "true", { timeout: 15000 });
  await checkScenePixels(page, "canvas.homeland-sky");
  await expect(homeland).toContainText("Each light is one of the 111 languages on this map.");
  // Another time of day, then back to the clock in Nepal.
  await page.getByLabel("Time of day in Nepal").fill("0");
  await expect(homeland).toContainText("Machapuchare at 12:00 am in Nepal. Night.");
  await homeland.getByRole("button", { name: "Now" }).click();
  await expect(homeland.getByRole("button", { name: "Now" })).toBeHidden();
  await checkWidth(page);
  const fontBytes = await page.evaluate(() => (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
    .filter(entry => new URL(entry.name).pathname.startsWith("/fonts/"))
    .reduce((sum, entry) => sum + entry.encodedBodySize, 0));
  expect(fontBytes).toBeGreaterThan(0);
  expect(fontBytes).toBeLessThanOrEqual(90 * 1024);
});

async function checkScenePixels(page: Page, selector: string) {
  await expect.poll(() => page.locator(selector).evaluate(canvas => {
    const sample = document.createElement("canvas");
    const context = sample.getContext("2d")!;
    context.drawImage(canvas as HTMLCanvasElement, 0, 0, 64, 32);
    return new Set(new Uint32Array(context.getImageData(0, 0, 64, 32).data.buffer)).size;
  })).toBeGreaterThan(64);
}

test("without WebGL a still of the mountains stands in", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(original, canvas, args) {
        return args[0] === "webgl2" ? null : Reflect.apply(original, canvas, args);
      },
    });
  });
  await page.goto("/");
  await page.locator(".homeland").scrollIntoViewIfNeeded();
  await expect(page.locator(".homeland")).toHaveAttribute("data-still", "true");
  await expect(page.locator(".homeland")).toHaveCSS("background-image", /himalaya-still\.webp/);
  expect((await page.request.get("/images/himalaya-still.webp")).ok()).toBe(true);
  await expect(page.locator(".homeland")).not.toContainText("Each light");
});

test("a dark light names its language and opens the contribute dialog", async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const homeland = page.locator(".homeland");
  await homeland.scrollIntoViewIfNeeded();
  await expect(homeland).toHaveAttribute("data-ready", "true");
  // Hovers over a grid of points until one is on a silent language, then selects it for real.
  const spot = await homeland.evaluate(async section => {
    const box = section.getBoundingClientRect();
    for (let y = box.height * 0.66; y < box.height * 0.88; y += 18) {
      for (let x = 20; x < box.width - 20; x += 24) {
        section.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", clientX: box.left + x, clientY: box.top + y, bubbles: true }));
        // Two frames: the tooltip is redrawn after the first.
        for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
        if (section.querySelector(".homeland-tip")?.textContent?.includes("Still silent")) return { x, y };
      }
    }
    return null;
  });
  expect(spot).not.toBeNull();
  const name = await page.locator(".homeland-tip strong").textContent();
  if (isMobile) await homeland.tap({ position: spot! });
  else await homeland.click({ position: spot! });
  await expect(page.getByRole("dialog")).toContainText(name!);
});

test("map and district picker stay synchronized", async ({ page }) => {
  await page.goto("/");
  await page.locator('path[data-district-slug="saptari"]').click();
  await checkDistrict(page, "Saptari", "96.2%");
  await page.locator("select").selectOption("jajarkot");
  await checkDistrict(page, "Jajarkot", "99.8%");
});

test("deep link includes server markup and survives history navigation", async ({ page }) => {
  const response = await page.goto("/siraha");
  expect(await response!.text()).toContain("Mother tongues of Siraha");
  await checkDistrict(page, "Siraha", "93.2%");
  await page.locator("select").selectOption("jajarkot");
  await checkDistrict(page, "Jajarkot", "99.8%");
  await page.goBack();
  await checkDistrict(page, "Siraha", "93.2%");
  await page.goForward();
  await checkDistrict(page, "Jajarkot", "99.8%");
});

test("global open models increase national coverage", async ({ page }) => {
  await page.goto("/");
  const ttsStat = page.locator(".hero-stat-tts .hero-stat-val");
  await page.getByRole("button", { name: "Global Open" }).click();
  await expect(page.locator(".headline-pct")).toHaveText("95.8%");
  await expect(ttsStat).toHaveText("91.7%");
  await expect(page.locator(".hero-stat-stt .hero-stat-val")).toHaveText("95.8%");
  await expect(page.locator('a[href="https://huggingface.co/gentleman101/bhojpuri-f5-tts"]').first()).toBeVisible();
  await page.getByRole("button", { name: "Nepali Labs" }).click();
  await expect(ttsStat).toHaveText("78.2%");
});

test("Doteli has open models only in the global view", async ({ page }) => {
  await page.goto("/doti");
  const doteli = page.locator("li.lang", { has: page.getByText("Doteli", { exact: true }) });
  await expect(doteli.getByRole("button", { name: /Add TTS for Doteli/ })).toBeVisible();
  await page.getByRole("button", { name: "Global Open" }).click();
  await expect(doteli.locator('a[href="https://huggingface.co/k2-fsa/OmniVoice"]')).toHaveText("Model");
  await doteli.getByRole("button", { name: "Doteli Speech Recognition (verified)" }).click();
  await expect(doteli.locator('a[href="https://huggingface.co/facebook/omniASR-LLM-7B"]')).toHaveText("Model page");
});

test("Enter selects a focused district", async ({ page }) => {
  await page.goto("/");
  const path = page.locator('path[data-district-slug="siraha"]');
  await path.focus();
  await expect(path).toBeFocused();
  await page.keyboard.press("Enter");
  await checkDistrict(page, "Siraha", "93.2%");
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

  // 2b. Rail 'Add a model via pull request' snippet matches the exact data/models.json schema
  const railSnippet = await page.locator('.rail pre.snippet[aria-label="Example entry"]').innerText();
  const parsedRail = JSON.parse(railSnippet);
  for (const key of ["id", "name", "lab", "labUrl", "modelUrl", "scope", "modality", "availability", "status", "censusLanguageIds", "modelLicense", "verifiedAt", "sample"]) {
    expect(parsedRail).toHaveProperty(key);
  }
  expect(parsedRail.sample).toBeNull();

  // 3. Clicking 'Add TTS' on Bhojpuri opens prefilled PR modal with modelUrl + optional demoUrl & notes
  const bhojpuriBtn = page.getByRole("button", { name: /Add TTS for Bhojpuri/i });
  await bhojpuriBtn.click();
  const prDialog = page.getByRole("dialog", { name: /Bhojpuri/i });
  await expect(prDialog).toBeVisible();
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"name": "Bhojpuri TTS"');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"modelUrl":');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"status": "verified"');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"modality": "tts"');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"censusLanguageIds": [');
  await prDialog.locator('input[name="modelUrl"]').fill("https://huggingface.co/nepal-ai/bhojpuri-v1");
  await prDialog.locator('input[name="demoUrl"]').fill("https://nepal-ai.org/bhojpuri-demo");
  await prDialog.locator('input[name="notes"]').fill("Open Bhojpuri TTS checkpoint.");
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"modelUrl": "https://huggingface.co/nepal-ai/bhojpuri-v1"');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"demoUrl": "https://nepal-ai.org/bhojpuri-demo"');
  await expect(prDialog.locator("pre.modal-snippet")).toContainText('"notes": "Open Bhojpuri TTS checkpoint."');
  await checkWidth(page);
  await page.keyboard.press("Escape");
  await expect(prDialog).toHaveCount(0);

  // 3b. Expanding a multi-model row keeps the chevron inside the button when open and closes cleanly
  const newaRow = page.locator("li.lang", { has: page.getByText("Nepal Bhasa", { exact: true }) });
  await newaRow.scrollIntoViewIfNeeded();
  const moreBtn = newaRow.locator("button.row-more");
  await moreBtn.click();
  await expect(moreBtn).toHaveAttribute("aria-expanded", "true");
  await expect(newaRow.locator(".row-drawer")).toHaveAttribute("data-state", "open");
  await page.waitForTimeout(260);
  const btnBox = (await moreBtn.boundingBox())!;
  const chevBox = (await moreBtn.locator("path.chevron").boundingBox())!;
  expect(chevBox.x).toBeGreaterThanOrEqual(btnBox.x);
  expect(chevBox.y).toBeGreaterThanOrEqual(btnBox.y);
  expect(chevBox.x + chevBox.width).toBeLessThanOrEqual(btnBox.x + btnBox.width + 1);
  expect(chevBox.y + chevBox.height).toBeLessThanOrEqual(btnBox.y + btnBox.height + 1);
  await moreBtn.click();
  await expect(moreBtn).toHaveAttribute("aria-expanded", "false");
  await expect(newaRow.locator(".row-drawer")).toHaveCount(0);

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
  await expect(tts.locator(".voices-range")).toHaveText("1–6 of 35");
  await expect(tts.locator(".pager-prev")).toHaveCount(0);
  await expect(stt.locator(".voices-range")).toHaveText("1–6 of 34");
  await expect(stt.locator(".pager-prev")).toHaveCount(0);
  await expect(stt.locator(".pager-next")).toBeVisible();
  await page.getByRole("button", { name: "Global Open" }).click();
  await page.locator("section.voices").scrollIntoViewIfNeeded();
  await expect(tts.locator(".pager-prev")).toHaveCount(0);
  await expect(tts.locator(".pager-next")).toBeVisible();
  await expect(tts.locator(".voices-range")).toHaveText("1–6 of 46");
  await tts.locator(".pager-next").click();
  await expect(tts.locator(".pager-prev")).toBeVisible();
  await expect(tts.locator(".voices-range")).toHaveText("7–12 of 46");
  for (let i = 0; i < 5; i++) await tts.locator(".pager-next").click();
  await expect(tts.locator(".voices-range")).toHaveText("37–42 of 46");
  await page.waitForTimeout(240);
  const prevXMid = Math.round((await tts.locator(".pager-prev").boundingBox())!.x);
  await tts.locator(".pager-next").click();
  await expect(tts.locator(".voices-range")).toHaveText("43–46 of 46");
  await expect(tts.locator(".pager-next")).toHaveCount(0);
  expect(Math.round((await tts.locator(".pager-prev").boundingBox())!.x)).toBe(prevXMid);
  for (let i = 0; i < 7; i++) await tts.locator(".pager-prev").click();
  await expect(tts.locator(".voices-range")).toHaveText("1–6 of 46");
  await expect(tts.locator(".pager-prev")).toHaveCount(0);
  await expect(stt.locator(".pager-prev")).toHaveCount(0);
  await expect(stt.locator(".voices-range")).toHaveText("1–6 of 52");
  await stt.locator(".pager-next").click();
  await expect(stt.locator(".pager-prev")).toBeVisible();
  await expect(stt.locator(".voices-range")).toHaveText("7–12 of 52");
  await expect(tts.locator(".voices-range")).toHaveText("1–6 of 46");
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

  // Panchthar: TTS 93.8% vs STT 93.8% renders deep plum in Both mode.
  await expect(page.locator('path[data-district-slug="panchthar"]')).toHaveAttribute("aria-label", "Panchthar: TTS 93.8% · STT 93.8% covered");

  await modes.getByRole("button", { name: "TTS" }).click();
  await expect(page.locator(".legend-both")).toHaveCount(0);
  await expect(page.locator(".legend-ramp .chip")).toHaveCount(10);
  await expect(page.locator(".legend-ramp .chip").last()).toHaveCSS("background-color", "rgb(200, 16, 46)");
  await expect(page.locator(".headline-pct")).toHaveText("78.2%");
  await expect(page.locator(".hero-stat-tts")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => { const [r, , b] = await rgb(page, "panchthar"); return r - b; }).toBeGreaterThan(60);
  expect((await page.locator(".map-foot").boundingBox())!.height).toBe(legendHeight);

  await modes.getByRole("button", { name: "STT" }).click();
  await expect(page.locator(".legend-ramp .chip").last()).toHaveCSS("background-color", "rgb(0, 56, 147)");
  await expect(page.locator(".headline-pct")).toHaveText("77.9%");
  await expect(page.locator(".hero-stat-stt")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => { const [r, , b] = await rgb(page, "panchthar"); return b - r; }).toBeGreaterThan(40);
  expect((await page.locator(".map-foot").boundingBox())!.height).toBe(legendHeight);

  // Global Open: Sarlahi (STT 99.1% vs TTS 40.0%) leans blue in Both mode.
  await modes.getByRole("button", { name: "Both" }).click();
  await page.getByRole("button", { name: "Global Open" }).click();
  await expect(page.locator('path[data-district-slug="sarlahi"]')).toHaveAttribute("aria-label", "Sarlahi: TTS 40.0% · STT 99.1% covered");
  await expect.poll(async () => { const [r, , b] = await rgb(page, "sarlahi"); return b - r; }).toBeGreaterThan(40);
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
  await expect(tip.locator(".tip-row").first()).toContainText("93.8%");
  await expect(tip.locator(".tip-row").last()).toContainText("93.8%");
  await page.locator(".mode-switch").getByRole("button", { name: "STT" }).click();
  await page.locator('path[data-district-slug="panchthar"]').hover();
  await expect(tip.locator(".tip-row")).toHaveCount(0);
  await expect(tip.locator(".tip-head")).toContainText("93.8%");
  await expect(tip).toContainText("Speech Recognition");
});

test("language rows switch between TTS and STT independently and prefill modality", async ({ page }) => {
  await page.goto("/");
  const hindi = page.locator("li.lang", { has: page.getByText("Hindi", { exact: true }) });
  const maithili = page.locator("li.lang", { has: page.getByText("Maithili", { exact: true }) });
  const nepali = page.locator("li.lang", { has: page.getByText("Nepali", { exact: true }) });
  await expect(maithili.locator('a[href="https://ampixa.com/playground/#/nepal37"]')).toHaveText("Live demo");
  await expect(maithili.locator('a[href="https://huggingface.co/ampixa/khatraTTS"]')).toHaveText("Model");
  await expect(hindi).toHaveAttribute("data-tab", "tts");
  await expect(hindi.locator('a[href="https://huggingface.co/ampixa/sanoTTS"]')).toHaveText("Model");
  await hindi.scrollIntoViewIfNeeded();
  const rowBox = () => hindi.evaluate(el => { const r = el.getBoundingClientRect(); return [(el as HTMLElement).offsetTop, r.height]; });
  const before = await rowBox();

  await hindi.getByRole("button", { name: "Hindi Speech Recognition (missing)" }).click();
  await expect(hindi).toHaveAttribute("data-tab", "stt");
  await expect(hindi.getByRole("button", { name: /Add STT for Hindi/ })).toBeVisible();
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

  await nepali.scrollIntoViewIfNeeded();
  await nepali.getByRole("button", { name: "Nepali Speech Recognition (verified)" }).click();
  await expect(nepali.getByRole("link", { name: "Shrota Tiny v9 live demo (opens in new tab)" })).toHaveAttribute("href", "https://nikithamal.github.io/asr/");
  await expect(nepali.locator(".row-more .num")).toHaveText("17");

  // The map's modality resets every row to its default tab.
  await page.locator(".mode-switch").getByRole("button", { name: "STT" }).click();
  await expect(page.locator("li.lang[data-tab=tts]")).toHaveCount(0);
  await expect(maithili.locator('a[href="https://ampixa.com/playground/#/asr37"]')).toHaveText("Live demo");

  await hindi.scrollIntoViewIfNeeded();
  await hindi.getByRole("button", { name: /Add STT for Hindi/ }).click();
  const dialog = page.getByRole("dialog", { name: /Hindi/ });
  const snippet = dialog.locator("pre.modal-snippet");
  await expect(dialog.locator('select[name="modality"]')).toHaveValue("stt");
  await expect(snippet).toContainText('"modality": "stt"');
  await expect(snippet).toContainText('"name": "Hindi ASR"');
  await expect(snippet).toContainText("/hindi-asr");
  await dialog.locator('select[name="modality"]').selectOption("tts");
  await expect(snippet).toContainText('"modality": "tts"');
  await expect(snippet).toContainText('"name": "Hindi TTS"');
  await expect(snippet).toContainText("/hindi-tts");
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
  await expect(stt.locator(".shelf-meta")).toContainText("34 languages · 19 models · spoken by 77.9% of Nepal");
  const nepali = stt.locator("li.voice").first();
  await expect(nepali).toContainText("Shrota Tiny v9");
  await expect(nepali.locator('a[href="https://nikithamal.github.io/asr/"]')).toHaveText("Live demo");
  await expect(nepali.locator('a[href="https://github.com/NikitHamal/asr/releases/tag/v9.0.0"]')).toHaveText("Model page");
  await expect(stt.locator("li.voice", { hasText: "Maithili" })).toContainText("Ampixa 37 (ASR)");
  await expect(stt.locator("li.voice", { hasText: "Maithili" }).locator('a[href="https://ampixa.com/playground/#/asr37"]')).toHaveText("Live demo");
  await expect(stt.locator("li.voice", { hasText: "Maithili" }).locator('a[href="https://huggingface.co/ampixa/khatraASR"]')).toHaveText("Model page");
  const tts = room.locator(".shelf-tts");
  await expect(tts.locator("li.voice", { hasText: "Maithili" }).locator('a[href="https://huggingface.co/ampixa/khatraTTS"]')).toHaveText("Model page");
  await expect(stt.locator("li.voice", { hasText: "Nepal Bhasa" })).toContainText("Newa & Nepali ASR");
  await expect(stt.locator("li.voice", { hasText: "Nepal Bhasa" }).locator('a[href="https://huggingface.co/ampixa/nepa-newa-tamang-translator"]')).toHaveText("Model page");

  await nepali.getByRole("button", { name: "All 17 models" }).click();
  const dialog = page.getByRole("dialog", { name: /Nepali/ });
  await expect(dialog.getByRole("button", { name: "STT (17)" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator(".model-row")).toHaveCount(17);
  await expect(dialog.locator(".model-row").first()).toContainText("Shrota Tiny v9");
  await dialog.getByRole("button", { name: "TTS (18)" }).click();
  await expect(dialog.getByRole("button", { name: "TTS (18)" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator(".model-row").first()).toContainText("Sakhiya");
  await checkWidth(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("scroll-top arrow appears once the nav bar is gone and keeps the selected district", async ({ page }) => {
  await page.goto("/siraha");
  const arrow = page.locator(".scroll-top");
  await expect(arrow).not.toHaveClass(/is-visible/);
  await page.evaluate(() => window.scrollTo(0, 80));
  await expect(arrow).toHaveClass(/is-visible/);
  await page.locator("#sources").scrollIntoViewIfNeeded();
  await expect(arrow).toHaveClass(/is-visible/);
  await expect(page.getByRole("button", { name: /Back to top/ })).toHaveCount(0);
  await arrow.click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page).toHaveURL("/siraha");
  await expect(arrow).not.toHaveClass(/is-visible/);
});

for (const path of ["/credits", "/keyboards"]) {
  test(`${path} has a scroll-top arrow once the nav bar is gone`, async ({ page }) => {
    await page.goto(path);
    const arrow = page.getByRole("link", { name: "Scroll back to top" });
    await expect(arrow).toBeHidden();
    for (const y of [80, 1e6]) {
      await page.evaluate(top => window.scrollTo(0, top), y);
      await expect(arrow).toBeVisible();
      await expect(arrow).toHaveCSS("opacity", "1");
    }
    await arrow.click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });
}

test("moving between pages fades over, and the bar keeps its height", async ({ page }) => {
  await page.addInitScript(() => addEventListener("pagereveal", event => {
    document.documentElement.dataset["faded"] = String((event as Event & { viewTransition: unknown }).viewTransition !== null);
  }));
  await page.goto("/");
  const height = () => page.locator(".topbar").evaluate(el => el.getBoundingClientRect().height);
  const atlasBar = await height();
  for (const [link, path] of [[".keyboards-link", "/keyboards"], ['.toplinks a[href="/credits"]', "/credits"], ['.toplinks a[href="/"]', "/"]] as const) {
    await page.locator(link).click();
    await expect(page).toHaveURL(path);
    await expect(page.locator("html")).toHaveAttribute("data-faded", "true");
    expect(await height()).toBe(atlasBar);
  }
});

test("links to other sites open in a new tab", async ({ page }) => {
  for (const path of ["/", "/siraha", "/credits", "/keyboards", "/404.html"]) {
    await page.goto(path);
    const links = await page.locator('a[href^="http"]').evaluateAll(all => all.map(a => [a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel")]));
    expect(links.length).toBeGreaterThan(0);
    for (const [href, target, rel] of links) expect([href, target, rel]).toEqual([href, "_blank", "noopener"]);
  }
});

test("reloading a district route and clicking the BoliAtlas header resets URL, title, canonical, and page copy", async ({ page }) => {
  await page.goto("/");
  await page.locator('path[data-district-slug="kathmandu"]').click();
  await expect(page).toHaveURL("/kathmandu");
  await expect(page).toHaveTitle("Kathmandu — 95.4% covered · BoliAtlas");

  await page.reload();
  await expect(page).toHaveTitle("Kathmandu — 95.4% covered · BoliAtlas");
  await expect(page.locator(".ledger-block h2")).toHaveText("Mother tongues of Kathmandu");

  await page.locator("a.wordmark").click();
  await expect(page).toHaveURL("/");
  await expect(page).toHaveTitle("BoliAtlas — Nepal's Voice Atlas");
  await expect(page.locator("h1")).toContainText("78.2% of Nepal");
  await expect(page.locator(".scope-name")).toHaveText("All Nepal");
  await expect(page.locator(".ledger-block h2")).toHaveText("Mother tongues of Nepal");
  await expect(page.locator(".rail h2").first()).toHaveText("Most silent districts");
  expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toMatch(/\/$/);
});

test("district spotlight national benchmark label never overlaps 0% or 100%", async ({ page }) => {
  await page.goto("/rautahat");
  await page.getByRole("button", { name: "Global Open" }).click();
  const scales = page.locator(".compare-scale");
  await expect(scales).toHaveCount(2);
  for (const scale of await scales.all()) {
    const items = scale.locator("> span");
    const left = (await items.nth(0).boundingBox())!;
    const mid = (await items.nth(1).boundingBox())!;
    const right = (await items.nth(2).boundingBox())!;
    const container = (await scale.boundingBox())!;
    expect(left.x + left.width).toBeLessThan(mid.x);
    expect(mid.x + mid.width).toBeLessThan(right.x);
    expect(right.x + right.width).toBeLessThanOrEqual(container.x + container.width + 1);
  }
  await checkWidth(page);
});

test("dialogs take focus, keep Tab inside, date the entry today, and give focus back", async ({ page }) => {
  await page.goto("/");
  for (const [opener, name] of [
    [page.getByRole("button", { name: /Add TTS for Bhojpuri/ }), /Bhojpuri/],
    [page.locator(".shelf-tts .voice-all").first(), /Nepali/],
  ] as const) {
    await opener.click();
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog).toBeFocused();
    const inside = () => dialog.evaluate(el => el.contains(document.activeElement));
    await page.keyboard.press("Shift+Tab");
    expect(await inside()).toBe(true);
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: /^Close/ })).toBeFocused();
    if (String(name) === "/Bhojpuri/") {
      const today = await page.evaluate(() => new Date().toLocaleDateString("sv-SE"));
      expect(JSON.parse(await dialog.locator("pre").innerText()).verifiedAt).toBe(today);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
});

test("the map is one Tab stop and arrow keys walk between districts", async ({ page }) => {
  await page.goto("/kathmandu");
  await expect(page.locator('path[role="button"][tabindex="0"]')).toHaveCount(1);
  await page.locator('path[data-district-slug="kathmandu"]').focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator('path[data-district-slug="bhaktapur"]')).toBeFocused();
  await expect(page.locator(".tooltip")).toContainText("Bhaktapur");
  await expect(page.locator('path[role="button"][tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/bhaktapur");
});

test("off-screen voice pages cannot be focused", async ({ page }) => {
  await page.goto("/");
  const pages = page.locator(".shelf-tts .voice-grid");
  await expect(pages.nth(0)).not.toHaveAttribute("inert");
  await expect(pages.nth(1)).toHaveAttribute("inert");
  await page.locator(".shelf-tts .pager-next").click();
  await expect(pages.nth(0)).toHaveAttribute("inert");
  await expect(pages.nth(1)).not.toHaveAttribute("inert");
  await expect(pages.nth(1).locator("a").first()).toBeVisible();
});

test("the credits page names and links every model, lab, dataset and tool", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "All sources & credits" }).click();
  await expect(page).toHaveURL(/\/credits$/);
  await expect(page).toHaveTitle("Sources & credits · BoliAtlas");
  await expect(page.locator('script:not([type="speculationrules"])')).toHaveCount(0);
  const hrefs = new Set(await page.locator("main a").evaluateAll(links => links.map(a => a.getAttribute("href"))));
  for (const m of models) {
    expect(hrefs).toContain(m.modelUrl);
    if ("demoUrl" in m) expect(hrefs).toContain(m.demoUrl);
    await expect(page.locator(".lab h3", { hasText: m.lab }).first()).toBeVisible();
  }
  for (const w of [...credits.data, ...credits.models, ...credits.datasets, ...credits.tools]) expect(hrefs).toContain(w.url);
  await checkWidth(page);
  await page.getByRole("link", { name: "Atlas", exact: true }).click();
  await expect(page.locator(".headline-pct")).toHaveText("78.2%");
});

test("the keyboards page shows every keyboard with its picture and links", async ({ page }) => {
  const { scripts } = keyboardData;
  const keyboards = [...keyboardData.keyboards, ...keyboardData.tools];
  await page.goto("/");
  await checkWidth(page);
  await page.getByRole("link", { name: "Keyboards", exact: true }).click();
  await expect(page).toHaveURL(/\/keyboards$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Keyboards for Nepal’s languages");
  await expect(page.locator(".kb")).toHaveCount(keyboards.length);
  const hrefs = new Set(await page.locator(".kb a").evaluateAll(links => links.map(a => a.getAttribute("href"))));
  for (const k of keyboards) for (const link of k.links) expect(hrefs).toContain(link.url);
  const broken = await page.locator(".kb img").evaluateAll(async images => {
    const failed: string[] = [];
    for (const image of images as HTMLImageElement[]) {
      image.loading = "eager";
      await image.decode().catch(() => failed.push(image.src));
    }
    return failed;
  });
  expect(broken).toEqual([]);
  await checkWidth(page);
  const last = scripts.at(-1)!;
  await page.getByRole("link", { name: last.name, exact: true }).click();
  await expect(page.locator(`#${last.id} h2`)).toBeInViewport();
  await page.getByRole("link", { name: "Fonts and converters", exact: true }).click();
  await expect(page.locator("#tools h2")).toBeInViewport();
  await expect(page.locator("#tools .kb")).toHaveCount(keyboardData.tools.length);
});

test("the device filter keeps only keyboards for that device", async ({ page }) => {
  const listed = [...keyboardData.keyboards, ...keyboardData.tools];
  await page.goto("/keyboards");
  for (const [label, id] of [["iPhone", "iphone"], ["Linux", "linux"], ["Web", "web"]] as const) {
    await page.getByRole("radio", { name: label, exact: true }).check();
    const expected = listed.filter(k => k.links.some(l => l.on.includes(id))).length;
    await expect(page.locator(".kb:visible")).toHaveCount(expected);
    for (const section of await page.locator(".kb-section").all()) expect(await section.locator(".kb:visible").count()).toBeGreaterThan(0);
  }
  await page.getByRole("radio", { name: "All devices" }).check();
  await expect(page.locator(".kb:visible")).toHaveCount(listed.length);
});

test("a new device glides back up to the first keyboard", async ({ page }) => {
  await page.goto("/keyboards");
  const first = page.locator(".kb-section").first();
  const top = () => first.evaluate(el => Math.round(el.getBoundingClientRect().top));
  const before = await page.evaluate(() => window.scrollY);
  await page.getByRole("radio", { name: "Mac", exact: true }).check();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  const row = first.locator(".kb-grid");
  await row.evaluate(el => el.scrollTo({ left: 600, behavior: "instant" }));
  await page.locator(".kb-section").nth(3).evaluate(el => el.scrollIntoView({ behavior: "instant" }));
  expect(await top()).toBeLessThan(0);
  const started = await page.locator("#on-android").evaluate(el => {
    (el as HTMLInputElement).click();
    return Math.round(document.querySelector(".kb-section")!.getBoundingClientRect().top);
  });
  expect(started).toBeLessThan(0);
  const gap = () => page.evaluate(() =>
    Math.abs(document.querySelector(".kb-section")!.getBoundingClientRect().top - document.querySelector(".device-filter")!.getBoundingClientRect().bottom));
  await expect.poll(gap).toBeLessThanOrEqual(4);
  expect(await row.evaluate(el => el.scrollLeft)).toBe(0);
  await expect(first.locator(".kb:visible").first()).toBeInViewport();
});

test("missing pages, sitemap and robots are built", async ({ page, request }) => {
  await page.goto("/404.html");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page is silent");
  await checkWidth(page);
  expect((await (await request.get("/sitemap.xml")).text()).match(/<loc>/g)).toHaveLength(80);
  expect(await (await request.get("/robots.txt")).text()).toContain("/sitemap.xml");
});

test("the PR builder refuses incomplete links", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Add TTS for Bhojpuri/ }).click();
  const dialog = page.getByRole("dialog", { name: /Bhojpuri/ });
  const copy = dialog.getByRole("button", { name: "Copy JSON" });
  await expect(copy).toBeEnabled();
  await dialog.locator('input[name="modelUrl"]').fill("huggingface.co/lab/model");
  await expect(copy).toBeDisabled();
  await expect(dialog.getByRole("status")).toContainText("https://");
  await dialog.locator('input[name="modelUrl"]').fill("https://huggingface.co/lab/model");
  await expect(copy).toBeEnabled();
});

test("models with a clip still link to their own page, and unstated census answers are disclosed", async ({ page }) => {
  await page.goto("/darchula");
  await expect(page.locator(".hero-stat-silent")).toContainText("incl. 27.2% not stated");
  await expect(page.locator(".ledger-block")).toContainText("no mother tongue for 27.2% of Darchula");
  await page.locator(".shelf-tts .voice-all").first().click();
  const first = page.getByRole("dialog").locator(".model-row").first();
  await expect(first.locator('a[href="https://huggingface.co/NikitHamal/sakhiya-gguf-v1"]')).toBeVisible();
  await expect(first.locator("button.row-play")).toBeVisible();
});
