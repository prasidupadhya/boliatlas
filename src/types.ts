export type ModelScope = "nepal_lab" | "global_open";
export type ModelModality = "tts" | "stt";
export type MapModalityMode = "both" | ModelModality;
export type CoverageFilter = "nepal_lab" | "all";
export type ModelAvailability = "open_source" | "open_weight" | "research_preview" | "hosted_only";
export type ModelStatus = "candidate" | "verified" | "retired";

export type AudioSample =
  | Readonly<{
      kind: "human";
      file: `audio/${string}.mp3`;
      sha256: string;
      phraseHash: string;
      durationMs: number;
      text: string;
      glossEn?: string;
      speakerCredit: string;
      license: "CC0-1.0" | "CC-BY-4.0" | "CC-BY-SA-4.0";
      consentRef: string;
      reviewedBy: string;
    }>
  | Readonly<{
      kind: "synthetic";
      file: `audio/${string}.mp3`;
      sha256: string;
      phraseHash: string;
      durationMs: number;
      text: string;
      glossEn?: string;
      credit: string;
      rightsBasis: string;
      evidenceRef: string;
      reviewedBy: string;
    }>;

export type VoiceModelEntry = Readonly<{
  id: string;
  name: string;
  lab: string;
  labUrl: string;
  modelUrl: string;
  demoUrl?: string;
  scope: ModelScope;
  modality: ModelModality;
  availability: ModelAvailability;
  status: ModelStatus;
  censusLanguageIds: readonly [string, ...string[]];
  modelLicense: string;
  verifiedAt: string;
  notes?: string;
  sample: AudioSample | null;
}>;

export type LanguageMeta = Readonly<{
  id: string;
  censusName: string;
  displayName: string;
  nativeName?: string;
  scriptName?: string;
  script?: string;
  family?: string;
  nationalProportion: number;
  nationalRank: number;
}>;

export type DistrictLanguageRow = Readonly<{
  languageId: string;
  rank: number;
  proportion: number;
}>;

export type DistrictRecord = Readonly<{
  id: string;
  slug: string;
  name: string;
  geoName: string;
  hq: string;
  province: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  languages: readonly DistrictLanguageRow[];
}>;

export type DistrictGeometry = Readonly<{
  id: string;
  slug: string;
  d: string;
  cx: number;
  cy: number;
}>;

export type MapBundle = Readonly<{
  viewBox: string;
  width: number;
  height: number;
  darchulaNorthLat: number;
  districts: readonly DistrictGeometry[];
}>;

export type AtlasBundle = Readonly<{
  generatedAt: string;
  nationalCensusPopulation2021: number;
  officialCensusMotherTonguesCount: number;
  hdxLanguageRowsCount: number;
  districts: readonly DistrictRecord[];
  languages: readonly LanguageMeta[];
  models: readonly VoiceModelEntry[];
}>;

export type LanguageCoverageStatus =
  | Readonly<{
      kind: "playable";
      models: readonly VoiceModelEntry[];
      playableModels: readonly VoiceModelEntry[];
    }>
  | Readonly<{
      kind: "verified_no_audio";
      models: readonly VoiceModelEntry[];
    }>
  | Readonly<{
      kind: "silent";
    }>;
