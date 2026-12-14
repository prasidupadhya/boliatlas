import assert from "node:assert/strict";
import test from "node:test";
import { compileAtlasData } from "../scripts/compile-data.js";
import {
  computeDistrictCoverage, computeDualDistrictCoverage, computeDualNationalCoverage, computeNationalCoverage,
  getDualLanguageStatus, getLanguageCoverageStatus, getModelsForLanguage, getVerifiedLanguageSet, isModelInFilter,
} from "../src/coverage.js";
import type { VoiceModelEntry } from "../src/types.js";

const atlas = compileAtlasData();
const saptari = atlas.districts.find(district => district.slug === "saptari")!;
const districtShare = (models: readonly VoiceModelEntry[]) =>
  computeDistrictCoverage(saptari, getVerifiedLanguageSet(models, "nepal_lab")).proportion;
const maithili: VoiceModelEntry = {
  ...atlas.models[0]!, id: "fixture-maithili", scope: "nepal_lab", status: "verified", censusLanguageIds: ["mait1250"], sample: null,
};

test("national totals partition the union without double counting", () => {
  for (const [filter, counts, shares] of [
    ["nepal_lab", [8, 3, 3, 8], [0.5102461966019189, 0.4782617118615603, 0.4782617118615603, 0.5102461966019189]],
    ["all", [24, 27, 22, 29], [0.8501568580899747, 0.8422422570283717, 0.8342058643879571, 0.8581932507303893]],
  ] as const) {
    const dual = computeDualNationalCoverage(atlas, filter);
    assert.deepEqual([dual.tts.coveredLanguageCount, dual.stt.coveredLanguageCount, dual.bothLanguageCount, dual.eitherLanguageCount], counts);
    assert.deepEqual([dual.tts.proportion, dual.stt.proportion, dual.bothProportion, dual.eitherProportion], shares);
    assert(Math.abs(dual.ttsOnlyProportion + dual.bothProportion - dual.tts.proportion) < 1e-12);
    assert(Math.abs(dual.sttOnlyProportion + dual.bothProportion - dual.stt.proportion) < 1e-12);
    assert.equal(computeNationalCoverage(atlas, filter).proportion, dual.eitherProportion);
    for (const mode of ["tts", "stt"] as const) assert.deepEqual(dual[mode], computeNationalCoverage(atlas, filter, mode));
  }
});

test("omitting modality includes both kinds of Nepali models", () => {
  const tts = getModelsForLanguage(atlas.models, "nepa1254", "nepal_lab", "tts");
  const stt = getModelsForLanguage(atlas.models, "nepa1254", "nepal_lab", "stt");
  assert.equal(tts.length, 9);
  assert.equal(stt.length, 9);
  assert.deepEqual(getModelsForLanguage(atlas.models, "nepa1254", "nepal_lab"), [...tts, ...stt]);
  assert(!isModelInFilter(stt[0]!, "all", "tts"));
  assert(isModelInFilter(stt[0]!, "nepal_lab"));
  const models = tts.filter(model => model.censusLanguageIds.length === 1);
  assert(models.length > 1);
  const result = computeNationalCoverage({ ...atlas, models }, "nepal_lab");
  assert.equal(result.coveredLanguageCount, 1);
  assert.equal(result.proportion, atlas.languages.find(language => language.id === "nepa1254")!.nationalProportion);
});

test("language status separates playback from recognition and respects scope", () => {
  const nepali = getDualLanguageStatus(atlas.models, "nepa1254", "nepal_lab");
  assert.equal(nepali.tts.kind, "playable");
  assert.equal(nepali.stt.kind, "verified_no_audio");
  assert.equal(getLanguageCoverageStatus(atlas.models, "nepa1254", "all").kind, "playable");
  assert.equal(getDualLanguageStatus(atlas.models, "limb1266", "nepal_lab").stt.kind, "silent");
  assert.equal(getDualLanguageStatus(atlas.models, "limb1266", "all").stt.kind, "verified_no_audio");
  assert.equal(getLanguageCoverageStatus(atlas.models, "maga1260", "all", "tts").kind, "silent");
  assert.equal(getLanguageCoverageStatus(atlas.models, "maga1260", "all").kind, "verified_no_audio");
});

test("district overlap and largest gaps distinguish neither from just one missing modality", () => {
  const district = { ...saptari, languages: ["Unknown", "tts", "stt", "both", "neither"].map((languageId, index) =>
    ({ languageId, rank: index + 1, proportion: [0.375, 0.25, 0.1875, 0.125, 0.0625][index]! })) };
  assert.deepEqual(computeDualDistrictCoverage(district, new Set(["tts", "both"]), new Set(["stt", "both"])), {
    ttsProportion: 0.375, sttProportion: 0.3125, bothProportion: 0.125, eitherProportion: 0.5625,
    ttsOnlyProportion: 0.25, sttOnlyProportion: 0.1875,
    topSilentTts: { languageId: "stt", proportion: 0.1875 }, topSilentStt: { languageId: "tts", proportion: 0.25 },
    topSilentBoth: { languageId: "neither", proportion: 0.0625 },
  });
  const covered = new Set(["tts", "stt", "both", "neither"]);
  const result = computeDualDistrictCoverage(district, covered, covered);
  assert.deepEqual([result.topSilentTts, result.topSilentStt, result.topSilentBoth], [null, null, null]);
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
  assert(Math.abs(districtShare(atlas.models) - 0.037) < 0.0005);
  assert(Math.abs(districtShare([...atlas.models, maithili]) - 0.8422) < 0.0001);
});
