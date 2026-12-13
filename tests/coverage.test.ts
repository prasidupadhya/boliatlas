import assert from "node:assert/strict";
import test from "node:test";
import { compileAtlasData } from "../scripts/compile-data.js";
import { computeDistrictCoverage, computeNationalCoverage, getModelsForLanguage, getVerifiedLanguageSet } from "../src/coverage.js";
import type { VoiceModelEntry } from "../src/types.js";

const atlas = compileAtlasData();
const national = computeNationalCoverage(atlas, "nepal_lab");
const saptari = atlas.districts.find(district => district.slug === "saptari")!;
const districtShare = (models: readonly VoiceModelEntry[]) =>
  computeDistrictCoverage(saptari, getVerifiedLanguageSet(models, "nepal_lab")).proportion;
const maithili: VoiceModelEntry = {
  ...atlas.models[0]!, id: "fixture-maithili", scope: "nepal_lab", status: "verified", censusLanguageIds: ["mait1250"], sample: null,
};

test("national coverage matches the baseline and increases with global models", () => {
  assert(Math.abs(national.proportion * 100 - 50.6948) <= 0.01);
  assert(computeNationalCoverage(atlas, "all").proportion > national.proportion);
});

test("four Nepali models count the language only once", () => {
  const models = getModelsForLanguage(atlas.models, "nepa1254", "nepal_lab");
  assert.equal(models.length, 4);
  const result = computeNationalCoverage({ ...atlas, models }, "nepal_lab");
  assert.equal(result.coveredLanguageCount, 1);
  assert.equal(result.proportion, atlas.languages.find(language => language.id === "nepa1254")!.nationalProportion);
});

test("candidate and retired models do not affect either filter", () => {
  for (const status of ["candidate", "retired"] as const) {
    for (const filter of ["all", "nepal_lab"] as const) {
      assert.equal(getVerifiedLanguageSet([{ ...maithili, status }], filter).size, 0);
    }
  }
});

test("removing audio does not remove coverage", () => {
  const models = atlas.models.map(model => ({ ...model, sample: null }));
  const playable = models.map(model => ({ ...model, sample: {
    kind: "synthetic", file: "audio/test.mp3", sha256: "0".repeat(64), phraseHash: "1".repeat(64), durationMs: 1000,
    credit: "Lab", reviewedBy: "Reviewer", text: "Test", evidenceRef: "Fixture", rightsBasis: "Fixture",
  } as const }));
  assert.deepEqual(computeNationalCoverage({ ...atlas, models: playable }, "nepal_lab"), computeNationalCoverage({ ...atlas, models }, "nepal_lab"));
  assert.equal(districtShare(playable), districtShare(models));
});

test("a verified Maithili model adds about 80.5 percentage points in Saptari", () => {
  assert(Math.abs(districtShare(atlas.models) - 0.034) < 0.0005);
  assert(Math.abs(districtShare([...atlas.models, maithili]) - 0.839) < 0.001);
});
