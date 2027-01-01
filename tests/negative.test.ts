import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { after, test } from "node:test";
import { compileAtlasData, VoiceModelSchema } from "../scripts/compile-data.js";
import { compileCredits } from "../scripts/compile-credits.js";
import { compileKeyboards } from "../scripts/compile-keyboards.js";
import { compileMapBundle } from "../scripts/compile-map.js";
import { scanForSecrets, validateAll, validateAudioSample } from "../scripts/validate.js";
import type { AudioSample } from "../src/types.js";

const root = mkdtempSync(resolve(tmpdir(), "boliatlas-"));
after(() => rmSync(root, { recursive: true, force: true }));
const atlas = compileAtlasData();
const map = await compileMapBundle();
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

test("models require a single supported modality", () => {
  for (const modality of [undefined, null, "both", "asr", ""]) {
    assert.equal(VoiceModelSchema.safeParse({ ...atlas.models[0], modality }).success, false);
  }
});

test("recognizers cannot carry a synthesized sample", () => {
  const models = atlas.models.map(model => model.modality === "stt" ? { ...model, sample: atlas.models[0]!.sample } : model);
  assert.throws(() => validateAll({ ...atlas, models }, map), /unexpected STT sample/);
});

test("75 features fail the GeoJSON count gate even with a valid checksum", () => {
  cpSync(resolve(import.meta.dirname, "../data"), resolve(root, "data"), { recursive: true });
  const sourcePath = resolve(root, "data/sources.json");
  const sources = JSON.parse(readFileSync(sourcePath, "utf8"));
  const file = "data/raw/districts-chuche.geojson";
  const geo = JSON.parse(readFileSync(resolve(root, file), "utf8"));
  geo.features.length = 75;
  const content = JSON.stringify(geo);
  writeFileSync(resolve(root, file), content);
  for (const entry of Object.values<{ path: string; sha256: string }>(sources.files)) {
    if (entry.path === file) entry.sha256 = sha(content);
  }
  writeFileSync(sourcePath, JSON.stringify(sources));
  assert.throws(() => compileAtlasData(root), /Expected 77 district features.*75/);
});

test("swapped Rukum IDs fail the geometry join", () => {
  const districts = map.districts.map(shape => {
    if (!shape.slug.startsWith("rukum-")) return shape;
    return { ...shape, slug: shape.slug === "rukum-east" ? "rukum-west" : "rukum-east" };
  });
  assert.throws(() => validateAll(atlas, { ...map, districts }), /Orphan geometry/);
});

test("a 0.97 sum and a duplicate observation fail distinct gates", () => {
  const [first, ...others] = atlas.districts;
  const rows = first!.languages;
  const scaled = rows.map(row => ({ ...row, proportion: row.proportion * 0.97 }));
  const check = (languages: typeof rows) => validateAll({ ...atlas, districts: [{ ...first!, languages }, ...others] }, map);
  assert.throws(() => check(scaled), /proportion sum/);
  assert.throws(() => check([...rows, rows[0]!]), /Duplicate district-language/);
});

function makeSample(signal: string): AudioSample {
  mkdirSync(resolve(root, "public/audio"), { recursive: true });
  const file = resolve(root, "public/audio/test.mp3");
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", signal, "-t", "1", file]);
  return {
    kind: "synthetic", file: "audio/test.mp3", text: " Test ", phraseHash: sha("Test"), durationMs: 1000,
    sha256: sha(readFileSync(file)), credit: "Test", reviewedBy: "Reviewer", rightsBasis: "Fixture", evidenceRef: "Fixture",
  };
}

test("audible MP3 passes until the phrase or checksum changes", () => {
  const sample = makeSample("sine=frequency=440:sample_rate=24000");
  validateAudioSample(sample, root);
  assert.throws(() => validateAudioSample({ ...sample, text: "Edited" }, root), /phraseHash/);
  assert.throws(() => validateAudioSample({ ...sample, sha256: "0".repeat(64) }, root), /SHA-256/);
});

test("a decodable but silent MP3 fails signal validation", () => {
  const sample = makeSample("anullsrc=r=24000:cl=mono");
  assert.throws(() => validateAudioSample(sample, root), /silent or missing audio signal/);
});

test("schema rejects missing rights and empty review", () => {
  const sample = makeSample("sine=frequency=440:sample_rate=24000");
  const parse = (value: unknown) => VoiceModelSchema.safeParse({ ...atlas.models[0], sample: value }).success;
  assert(parse(sample));
  assert(!parse({ ...sample, rightsBasis: undefined }));
  assert(!parse({ ...sample, reviewedBy: "" }));
});

test("nested build assets cannot contain tokens or private keys", () => {
  const dist = resolve(root, "dist");
  mkdirSync(resolve(dist, "assets"), { recursive: true });
  for (const secret of ["tk_live_canary123456", "-----BEGIN RSA PRIVATE KEY-----"]) {
    writeFileSync(resolve(dist, "assets/app.js"), secret);
    assert.throws(() => scanForSecrets(dist), /Possible secret/);
  }
});

test("credits must point at labs and models that exist", () => {
  assert.throws(() => compileCredits(atlas.models.filter(model => model.lab !== "Naamche Labs")), /unknown lab: Naamche Labs/);
  assert.throws(() => compileCredits(atlas.models.filter(model => model.id !== "ampixa-sanoasr")), /unknown model: ampixa-sanoasr/);
});

test("a keyboard script must name a census language that exists", () => {
  assert.throws(() => compileKeyboards({ ...atlas, languages: atlas.languages.filter(language => language.id !== "limb1266") }),
    /limbu names an unknown language: limb1266/);
});
