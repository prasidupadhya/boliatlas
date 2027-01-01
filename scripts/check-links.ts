import { setTimeout as sleep } from "node:timers/promises";
import { compileCredits } from "./compile-credits.js";
import { compileAtlasData } from "./compile-data.js";
import { compileKeyboards } from "./compile-keyboards.js";

async function checkUrl(url: string, attempt = 0): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "LinkCheck/1.0" },
      signal: AbortSignal.timeout(15_000),
    });
    // Hugging Face throttles bursts; wait and ask again instead of calling the link dead.
    if (res.status === 429 && attempt < 8) {
      await sleep(Math.min(Number(res.headers.get("retry-after")) || 20, 60) * 1000);
      return checkUrl(url, attempt + 1);
    }
    if (!res.ok) {
      return { ok: false, detail: `HTTP ${res.status}` };
    }
    // Verify Hugging Face Spaces are actually RUNNING (not RUNTIME_ERROR or PAUSED)
    const spaceMatch = /^https:\/\/huggingface\.co\/spaces\/([^/]+\/[^/?#]+)/.exec(url);
    if (spaceMatch) {
      const apiRes = await fetch(`https://huggingface.co/api/spaces/${spaceMatch[1]}`, {
        headers: { "User-Agent": "LinkCheck/1.0" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!apiRes.ok) {
        return { ok: false, detail: `HF Space API HTTP ${apiRes.status}` };
      }
      const meta = (await apiRes.json()) as { runtime?: { stage?: string } };
      const stage = meta.runtime?.stage ?? "UNKNOWN";
      if (stage !== "RUNNING" && stage !== "RUNNING_BUILDING") {
        return { ok: false, detail: `HF Space stage=${stage}` };
      }
      return { ok: true, detail: `HTTP 200 (Space ${stage})` };
    }
    return { ok: true, detail: `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

// Nepal government sites answer only on some networks, so no reply from them is a warning, not a dead link.
const PATCHY = /\.gov\.np$/;

const atlas = compileAtlasData();
const credits = compileCredits(atlas.models);
const { keyboards, tools } = compileKeyboards(atlas);
const urls = [
  ...new Set([
    ...atlas.models.flatMap((m) => [m.modelUrl, m.labUrl, ...(m.demoUrl ? [m.demoUrl] : [])]),
    ...Object.values(credits.labs).flatMap((l) => [l.url, l.paper].filter((u) => u !== undefined)),
    ...[...credits.data, ...credits.models, ...credits.datasets, ...credits.tools].map((w) => w.url),
    ...[...keyboards, ...tools].flatMap((k) => [...k.links.map((l) => l.url), ...(k.source ? [k.source] : [])]),
  ]),
];

let failures = 0;
const queue = [...urls];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
      const result = await checkUrl(url);
      const warn = !result.ok && PATCHY.test(new URL(url).hostname) && !result.detail.startsWith("HTTP");
      console.log(`[${result.ok ? "OK  " : warn ? "WARN" : "FAIL"}] ${result.detail.padEnd(26)} ${url}`);
      if (!result.ok && !warn) failures += 1;
    }
  }),
);

if (failures > 0) {
  console.error(`\n${failures} outbound link(s) failed live check.`);
  process.exit(1);
}
console.log(`\nAll ${urls.length} outbound links checked.`);
