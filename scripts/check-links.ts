import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { VoiceModelEntry } from "../src/types.js";

const ROOT = resolve(import.meta.dirname, "..");

async function checkUrl(url: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "BoliAtlas-LinkCheck/1.0" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      return { ok: false, detail: `HTTP ${res.status}` };
    }
    // Verify Hugging Face Spaces are actually RUNNING (not RUNTIME_ERROR or PAUSED)
    const spaceMatch = /^https:\/\/huggingface\.co\/spaces\/([^/]+\/[^/?#]+)/.exec(url);
    if (spaceMatch) {
      const apiRes = await fetch(`https://huggingface.co/api/spaces/${spaceMatch[1]}`, {
        headers: { "User-Agent": "BoliAtlas-LinkCheck/1.0" },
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

const models = JSON.parse(readFileSync(resolve(ROOT, "data/models.json"), "utf8")) as VoiceModelEntry[];
const urls = new Set<string>();
for (const m of models) {
  urls.add(m.modelUrl);
  urls.add(m.labUrl);
  if (m.demoUrl) urls.add(m.demoUrl);
}

let failures = 0;
for (const url of urls) {
  const result = await checkUrl(url);
  const tag = result.ok ? "OK  " : "FAIL";
  console.log(`[${tag}] ${result.detail.padEnd(26)} ${url}`);
  if (!result.ok) failures += 1;
}

if (failures > 0) {
  console.error(`\n${failures} outbound model/lab link(s) failed live check.`);
  process.exit(1);
}
console.log(`\nAll ${urls.size} outbound model/lab links verified live.`);
