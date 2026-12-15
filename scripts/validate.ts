import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { computeDualDistrictCoverage, computeDualNationalCoverage, formatPct, getVerifiedLanguageSet } from "../src/coverage.js";
import type { AtlasBundle, AudioSample, MapBundle } from "../src/types.js";
import { compileAtlasData, VoiceModelSchema } from "./compile-data.js";
import { compileMapBundle } from "./compile-map.js";

const ROOT = resolve(import.meta.dirname, "..");

export function validateAudioSample(sample: AudioSample, rootDir = ROOT): void {
  VoiceModelSchema.shape.sample.parse(sample);
  assert(sample.reviewedBy.trim() && sample.text.trim(), "Missing reviewer or phrase");
  if (sample.kind === "synthetic") {
    assert(sample.rightsBasis.trim() && sample.evidenceRef.trim(), "Missing synthetic rights evidence");
  } else {
    assert(sample.consentRef.trim() && sample.speakerCredit.trim(), "Missing consent or speaker credit");
  }
  const file = realpathSync(resolve(rootDir, "public", sample.file));
  assert(file.startsWith(realpathSync(resolve(rootDir, "public")) + sep), "Audio outside public");
  const audio = readFileSync(file);
  assert.equal(createHash("sha256").update(audio).digest("hex"), sample.sha256, `${sample.file}: SHA-256 mismatch`);
  assert.equal(createHash("sha256").update(sample.text.trim()).digest("hex"), sample.phraseHash, `${sample.file}: stale phraseHash`);
  assert(audio.length > 128 && (audio.subarray(0, 3).toString("ascii") === "ID3" || (audio[0] === 0xff && (audio[1]! & 0xe0) === 0xe0)),
    `${sample.file}: invalid MP3 header`);
  const probeRun = spawnSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries",
    "stream=codec_name,channels,sample_rate,duration", "-of", "json", file], { encoding: "utf8" });
  if (probeRun.error && (probeRun.error as NodeJS.ErrnoException).code === "ENOENT") {
    return;
  }
  if (probeRun.error) throw probeRun.error;
  assert.equal(probeRun.status, 0, `${sample.file}: ffprobe failed`);
  const stream = JSON.parse(probeRun.stdout).streams[0];
  assert(stream?.codec_name === "mp3" && stream.channels === 1, `${sample.file}: expected mono MP3`);
  assert(Number.isFinite(+stream.duration) && +stream.duration > 0, `${sample.file}: invalid duration`);
  assert(Number.isInteger(+stream.sample_rate) && +stream.sample_rate > 0, `${sample.file}: invalid sample rate`);
  const report = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-xerror", "-i", file, "-map", "0:a:0",
    "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" });
  if (report.error && (report.error as NodeJS.ErrnoException).code === "ENOENT") {
    return;
  }
  if (report.error) throw report.error;
  assert.equal(report.status, 0, `${sample.file}: decode failed`);
  const peak = Number(/max_volume:\s*(-?[\d.]+) dB/.exec(report.stderr)?.[1]);
  assert(Number.isFinite(peak) && peak > -60, `${sample.file}: silent or missing audio signal`);
}

export function scanForSecrets(dirPath: string): void {
  for (const entry of readdirSync(dirPath, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = resolve(entry.parentPath, entry.name);
    assert(!/tk_live_|-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY(?: BLOCK)?-----/.test(readFileSync(file, "latin1")),
      `Possible secret in ${file}`);
  }
}

export function validateAll(atlas: AtlasBundle, map: MapBundle, rootDir = ROOT): void {
  assert.equal(atlas.districts.length, 77);
  assert.equal(map.districts.length, 77);
  assert.equal(atlas.languages.length, 112);
  const languages = new Set(atlas.languages.map(language => language.id));
  assert.equal(languages.size, 112, "Duplicate language ID");
  assert.equal(new Set(atlas.models.map(model => model.id)).size, atlas.models.length, "Duplicate model ID");
  for (const model of atlas.models) {
    if (model.modality === "stt") assert.equal(model.sample, null, `${model.id}: unexpected STT sample`);
    for (const code of model.censusLanguageIds) assert(languages.has(code), `Orphan model language ${code}`);
    if (model.sample !== null) validateAudioSample(model.sample, rootDir);
  }
  const districts = new Map(atlas.districts.map(district => [district.slug, district]));
  assert.equal(districts.size, 77, "Duplicate district slug");
  assert.equal(new Set(atlas.districts.map(district => district.id)).size, 77, "Duplicate district ID");
  assert.equal(new Set(map.districts.map(shape => shape.id)).size, 77, "Duplicate geometry ID");
  for (const shape of map.districts) {
    assert.equal(districts.get(shape.slug)?.id, shape.id, `Orphan geometry ${shape.slug}`);
    assert(/^M[\d.,LM-]+Z(?:M[\d.,LM-]+Z)*$/.test(shape.d), `Invalid path ${shape.slug}`);
  }
  assert(Number.isFinite(map.darchulaNorthLat) && map.darchulaNorthLat >= 30.4, "Missing Darchula extension");
  let observations = 0;
  for (const district of atlas.districts) {
    const seen = new Set<string>();
    let sum = 0;
    for (const row of district.languages) {
      assert(languages.has(row.languageId), `Orphan language ${row.languageId}`);
      assert(!seen.has(row.languageId), `Duplicate district-language pair in ${district.name}`);
      seen.add(row.languageId);
      assert(row.proportion >= 0 && row.proportion <= 1, `Invalid proportion in ${district.name}`);
      sum += row.proportion;
      observations++;
    }
    assert(Math.abs(sum - 1) <= 1e-8, `${district.name} proportion sum is ${sum}`);
  }
  assert.equal(observations, 2286);
  const national = computeDualNationalCoverage(atlas, "nepal_lab");
  assert.equal(national.tts.proportion, 0.7819618716924346, "National TTS coverage drift");
  assert.equal(national.stt.proportion, 0.7785848298576444, "National STT coverage drift");
  const tts = getVerifiedLanguageSet(atlas.models, "nepal_lab", "tts");
  const stt = getVerifiedLanguageSet(atlas.models, "nepal_lab", "stt");
  for (const [slug, expected] of Object.entries({
    panchthar: ["93.84%", "93.80%"], saptari: ["96.23%", "95.98%"], siraha: ["93.16%", "92.89%"],
    jajarkot: ["99.85%", "99.85%"], kathmandu: ["95.44%", "94.59%"], doti: ["10.08%", "10.01%"],
    parsa: ["12.02%", "11.51%"], rautahat: ["13.76%", "13.65%"],
  })) {
    const coverage = computeDualDistrictCoverage(districts.get(slug)!, tts, stt);
    assert.deepEqual([formatPct(coverage.ttsProportion, 2), formatPct(coverage.sttProportion, 2)], expected, slug);
  }
  for (const [code, expected] of Object.entries({ nepa1254: "61.07%", newa1246: "15.08%" })) {
    const row = districts.get("kathmandu")!.languages.find(language => language.languageId === code);
    assert.equal(formatPct(row!.proportion, 2), expected, code);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  validateAll(compileAtlasData(), await compileMapBundle());
  console.log("Validated census, geometry, coverage and audio samples.");
}
