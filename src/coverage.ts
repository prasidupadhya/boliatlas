import type {
  AtlasBundle,
  CoverageFilter,
  DistrictRecord,
  LanguageCoverageStatus,
  LanguageMeta,
  VoiceModelEntry,
} from "./types.js";

export function isModelInFilter(model: VoiceModelEntry, filter: CoverageFilter): boolean {
  if (model.status !== "verified") return false;
  if (filter === "nepal_lab") return model.scope === "nepal_lab";
  return true;
}

export function getVerifiedLanguageSet(
  models: readonly VoiceModelEntry[],
  filter: CoverageFilter,
): Set<string> {
  const covered = new Set<string>();
  for (const model of models) {
    if (!isModelInFilter(model, filter)) continue;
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
): readonly VoiceModelEntry[] {
  return models.filter(
    (model) => isModelInFilter(model, filter) && model.censusLanguageIds.includes(languageId),
  );
}

export function getLanguageCoverageStatus(
  models: readonly VoiceModelEntry[],
  languageId: string,
  filter: CoverageFilter,
): LanguageCoverageStatus {
  const matching = getModelsForLanguage(models, languageId, filter);
  if (matching.length === 0) {
    return { kind: "silent" };
  }
  const playable = matching.filter((m) => m.sample !== null);
  if (playable.length > 0) {
    return { kind: "playable", models: matching, playableModels: playable };
  }
  return { kind: "verified_no_audio", models: matching };
}

export function computeNationalCoverage(
  atlas: AtlasBundle,
  filter: CoverageFilter,
): Readonly<{
  proportion: number;
  coveredSpeakersEstimate: number;
  coveredLanguageCount: number;
  totalMappedLanguages: number;
}> {
  const covered = getVerifiedLanguageSet(atlas.models, filter);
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
  };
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
