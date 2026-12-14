import type {
  AtlasBundle,
  CoverageFilter,
  DistrictRecord,
  LanguageCoverageStatus,
  LanguageMeta,
  ModelModality,
  VoiceModelEntry,
} from "./types.js";

export function isModelInFilter(model: VoiceModelEntry, filter: CoverageFilter, modality?: ModelModality): boolean {
  if (modality !== undefined && model.modality !== modality) return false;
  if (model.status !== "verified") return false;
  if (filter === "nepal_lab") return model.scope === "nepal_lab";
  return true;
}

export function getVerifiedLanguageSet(
  models: readonly VoiceModelEntry[],
  filter: CoverageFilter,
  modality?: ModelModality,
): Set<string> {
  const covered = new Set<string>();
  for (const model of models) {
    if (!isModelInFilter(model, filter, modality)) continue;
    for (const langId of model.censusLanguageIds) {
      covered.add(langId);
    }
  }
  return covered;
}

export function getModelsForLanguage(
  models: readonly VoiceModelEntry[],
  languageId: string,
  filter: CoverageFilter,
  modality?: ModelModality,
): readonly VoiceModelEntry[] {
  return models.filter(
    (model) => isModelInFilter(model, filter, modality) && model.censusLanguageIds.includes(languageId),
  );
}

export function getLanguageCoverageStatus(
  models: readonly VoiceModelEntry[],
  languageId: string,
  filter: CoverageFilter,
  modality?: ModelModality,
): LanguageCoverageStatus {
  const matching = getModelsForLanguage(models, languageId, filter, modality);
  if (matching.length === 0) {
    return { kind: "silent" };
  }
  const playable = matching.filter((m) => m.sample !== null);
  if (playable.length > 0) {
    return { kind: "playable", models: matching, playableModels: playable };
  }
  return { kind: "verified_no_audio", models: matching };
}

export function getDualLanguageStatus(
  models: readonly VoiceModelEntry[],
  languageId: string,
  filter: CoverageFilter,
) {
  return {
    tts: getLanguageCoverageStatus(models, languageId, filter, "tts"),
    stt: getLanguageCoverageStatus(models, languageId, filter, "stt"),
  } as const;
}

export function computeNationalCoverage(
  atlas: AtlasBundle,
  filter: CoverageFilter,
  modality?: ModelModality,
): Readonly<{
  proportion: number;
  coveredSpeakersEstimate: number;
  coveredLanguageCount: number;
  totalMappedLanguages: number;
}> {
  const covered = getVerifiedLanguageSet(atlas.models, filter, modality);
  return summarizeNationalCoverage(atlas, covered);
}

function summarizeNationalCoverage(atlas: AtlasBundle, covered: ReadonlySet<string>) {
  let proportion = 0;
  let coveredLanguageCount = 0;

  for (const lang of atlas.languages) {
    if (covered.has(lang.id)) {
      proportion += lang.nationalProportion;
      coveredLanguageCount += 1;
    }
  }

  return {
    proportion,
    coveredSpeakersEstimate: Math.round(proportion * atlas.nationalCensusPopulation2021),
    coveredLanguageCount,
    totalMappedLanguages: atlas.languages.length,
  } as const;
}

export function computeDualNationalCoverage(atlas: AtlasBundle, filter: CoverageFilter) {
  const ttsCovered = getVerifiedLanguageSet(atlas.models, filter, "tts");
  const sttCovered = getVerifiedLanguageSet(atlas.models, filter, "stt");
  let bothLanguageCount = 0;
  let eitherLanguageCount = 0;
  let bothProportion = 0;
  let eitherProportion = 0;
  let ttsOnlyProportion = 0;
  let sttOnlyProportion = 0;
  for (const { id, nationalProportion } of atlas.languages) {
    const speaks = ttsCovered.has(id);
    const recognizes = sttCovered.has(id);
    if (!speaks && !recognizes) continue;
    eitherLanguageCount++;
    eitherProportion += nationalProportion;
    if (speaks && recognizes) {
      bothLanguageCount++;
      bothProportion += nationalProportion;
    } else if (speaks) ttsOnlyProportion += nationalProportion;
    else sttOnlyProportion += nationalProportion;
  }
  return {
    tts: summarizeNationalCoverage(atlas, ttsCovered),
    stt: summarizeNationalCoverage(atlas, sttCovered),
    bothProportion, eitherProportion, ttsOnlyProportion, sttOnlyProportion,
    bothLanguageCount, eitherLanguageCount,
  } as const;
}

export function computeDistrictCoverage(
  district: DistrictRecord,
  coveredLanguageIds: ReadonlySet<string>,
): Readonly<{
  proportion: number;
  topSilent: Readonly<{ languageId: string; proportion: number }> | null;
  topCovered: Readonly<{ languageId: string; proportion: number }> | null;
}> {
  let proportion = 0;
  let topSilent: { languageId: string; proportion: number } | null = null;
  let topCovered: { languageId: string; proportion: number } | null = null;

  for (const row of district.languages) {
    if (coveredLanguageIds.has(row.languageId)) {
      proportion += row.proportion;
      if (topCovered === null || row.proportion > topCovered.proportion) {
        topCovered = { languageId: row.languageId, proportion: row.proportion };
      }
    } else if (row.languageId !== "Unknown") {
      if (topSilent === null || row.proportion > topSilent.proportion) {
        topSilent = { languageId: row.languageId, proportion: row.proportion };
      }
    }
  }

  return {
    proportion: Math.min(1, Math.max(0, proportion)),
    topSilent,
    topCovered,
  };
}

export function computeDualDistrictCoverage(
  district: DistrictRecord,
  ttsCovered: ReadonlySet<string>,
  sttCovered: ReadonlySet<string>,
) {
  const tts = computeDistrictCoverage(district, ttsCovered);
  const stt = computeDistrictCoverage(district, sttCovered);
  let topSilentBoth: typeof tts.topSilent = null;
  let bothProportion = 0;
  let eitherProportion = 0;
  let ttsOnlyProportion = 0;
  let sttOnlyProportion = 0;
  for (const { languageId, proportion } of district.languages) {
    const speaks = ttsCovered.has(languageId);
    const recognizes = sttCovered.has(languageId);
    if (speaks || recognizes) eitherProportion += proportion;
    if (speaks && recognizes) bothProportion += proportion;
    else if (speaks) ttsOnlyProportion += proportion;
    else if (recognizes) sttOnlyProportion += proportion;
    else if (languageId !== "Unknown" && (!topSilentBoth || proportion > topSilentBoth.proportion)) {
      topSilentBoth = { languageId, proportion };
    }
  }
  return {
    ttsProportion: tts.proportion, sttProportion: stt.proportion,
    bothProportion: Math.min(1, bothProportion), eitherProportion: Math.min(1, eitherProportion),
    ttsOnlyProportion: Math.min(1, ttsOnlyProportion), sttOnlyProportion: Math.min(1, sttOnlyProportion),
    topSilentTts: tts.topSilent, topSilentStt: stt.topSilent, topSilentBoth,
  } as const;
}

export function formatPct(proportion: number, decimals = 1): string {
  return `${(proportion * 100).toFixed(decimals)}%`;
}

export function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}

export function buildLanguageLookup(
  languages: readonly LanguageMeta[],
): ReadonlyMap<string, LanguageMeta> {
  return new Map(languages.map((l) => [l.id, l]));
}
