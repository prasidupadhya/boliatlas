import assert from "node:assert/strict";
import test from "node:test";
import { compileAtlasData } from "../scripts/compile-data.js";
import {
  computeDistrictCoverage, computeDualDistrictCoverage, computeDualNationalCoverage, computeNationalCoverage,
  getDualLanguageStatus, getLanguageCoverageStatus, getModelsForLanguage, getVerifiedLanguageSet, isModelInFilter,
} from "../src/coverage.js";
import type { VoiceModelEntry } from "../src/types.js";

const atlas = compileAtlasData();
const parsa = atlas.districts.find(district => district.slug === "parsa")!;
const districtShare = (models: readonly VoiceModelEntry[]) =>
  computeDistrictCoverage(parsa, getVerifiedLanguageSet(models, "nepal_lab")).proportion;
const bhojpuri: VoiceModelEntry = {
  ...atlas.models[0]!, id: "fixture-bhojpuri", scope: "nepal_lab", status: "verified", censusLanguageIds: ["bhoj1244"], sample: null,
};

test("national totals partition the union without double counting", () => {
  for (const [filter, counts, shares] of [
    ["nepal_lab", [35, 34, 34, 35], [0.7819618716924346, 0.7786156892103839, 0.7786156892103839, 0.7819618716924346]],
    ["all", [44, 51, 44, 51], [0.8989592443271422, 0.9407781933275357, 0.8989592443271422, 0.9407781933275357]],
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
  assert.equal(tts.length, 15);
  assert.equal(stt.length, 13);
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
  assert.equal(getDualLanguageStatus(atlas.models, "bhoj1244", "nepal_lab").stt.kind, "silent");
  assert.equal(getDualLanguageStatus(atlas.models, "bhoj1244", "all").stt.kind, "verified_no_audio");
  assert.equal(getLanguageCoverageStatus(atlas.models, "bajj1234", "all", "tts").kind, "silent");
  assert.equal(getLanguageCoverageStatus(atlas.models, "bajj1234", "all").kind, "verified_no_audio");
});

test("district overlap and largest gaps distinguish neither from just one missing modality", () => {
  const district = { ...parsa, languages: ["Unknown", "tts", "stt", "both", "neither"].map((languageId, index) =>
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
      assert.equal(getVerifiedLanguageSet([{ ...bhojpuri, status }], filter).size, 0);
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

test("a verified Bhojpuri model lifts Parsa coverage by its census share", () => {
  const bhojShare = parsa.languages.find(row => row.languageId === "bhoj1244")!.proportion;
  assert(Math.abs(districtShare(atlas.models) - 0.1202) < 0.001);
  assert(Math.abs(districtShare([...atlas.models, bhojpuri]) - (districtShare(atlas.models) + bhojShare)) < 1e-12);
});
