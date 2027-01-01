import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import type { AtlasBundle, DistrictRecord, LanguageMeta, VoiceModelEntry } from "../src/types.js";

const ROOT = resolve(import.meta.dirname, "..");

const SourcesSchema = z.object({
  pinnedAt: z.string().min(1),
  nationalCensusPopulation2021: z.number().int().positive(),
  officialCensusMotherTonguesCount: z.number().int().positive(),
  files: z.record(
    z.object({
      path: z.string().min(1),
      url: z.string().url(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      license: z.string().min(1),
      attribution: z.string().min(1),
    }),
  ),
});

const CsvRowSchema = z.object({
  location_code: z.string().min(1),
  location_name: z.string().min(1),
  location_level: z.string().min(1),
  language_code: z.string().min(1),
  language_name: z.string().min(1),
  language_rank: z.coerce.number().int().positive(),
  proportion_value: z.coerce.number().finite().min(0).max(1),
});

const LanguageOverrideSchema = z.record(
  z.object({
    displayName: z.string().min(1),
    nativeName: z.string().min(1).optional(),
    scriptName: z.string().min(1).optional(),
    script: z.string().min(1).optional(),
    family: z.string().min(1).optional(),
  }),
);

const HumanSampleSchema = z.object({
  kind: z.literal("human"),
  file: z.string().regex(/^audio\/[a-z0-9._-]+\.mp3$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  phraseHash: z.string().regex(/^[a-f0-9]{64}$/),
  durationMs: z.number().int().positive(),
  text: z.string().min(1),
  glossEn: z.string().min(1).optional(),
  speakerCredit: z.string().min(1),
  license: z.enum(["CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0"]),
  consentRef: z.string().min(1),
  reviewedBy: z.string().min(1),
});

const SyntheticSampleSchema = z.object({
  kind: z.literal("synthetic"),
  file: z.string().regex(/^audio\/[a-z0-9._-]+\.mp3$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  phraseHash: z.string().regex(/^[a-f0-9]{64}$/),
  durationMs: z.number().int().positive(),
  text: z.string().min(1),
  glossEn: z.string().min(1).optional(),
  credit: z.string().min(1),
  rightsBasis: z.string().min(1),
  evidenceRef: z.string().min(1),
  reviewedBy: z.string().min(1),
});

export const VoiceModelSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  lab: z.string().min(1),
  labUrl: z.string().url(),
  modelUrl: z.string().url(),
  demoUrl: z.string().url().optional(),
  scope: z.enum(["nepal_lab", "global_open"]),
  modality: z.enum(["tts", "stt"]),
  availability: z.enum(["open_source", "open_weight", "research_preview", "hosted_only"]),
  status: z.enum(["candidate", "verified", "retired"]),
  censusLanguageIds: z.array(z.string().min(1)).nonempty(),
  modelLicense: z.string().min(1),
  verifiedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().min(1).optional(),
  sample: z.union([HumanSampleSchema, SyntheticSampleSchema, z.null()]),
});

export const ModelsRegistrySchema = z.array(VoiceModelSchema);

function sha256File(absPath: string): string {
  return createHash("sha256").update(readFileSync(absPath)).digest("hex");
}

export function slugifyDistrict(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function compileAtlasData(rootDir = ROOT): AtlasBundle {
  const sources = SourcesSchema.parse(
    JSON.parse(readFileSync(resolve(rootDir, "data/sources.json"), "utf8")),
  );

  // Verify pinned input checksums
  for (const [key, entry] of Object.entries(sources.files)) {
    const abs = resolve(rootDir, entry.path);
    const actual = sha256File(abs);
    if (actual !== entry.sha256) {
      throw new Error(`Checksum mismatch for ${key} (${entry.path}): expected ${entry.sha256}, got ${actual}`);
    }
  }

  const aliases = z
    .record(z.string().min(1))
    .parse(JSON.parse(readFileSync(resolve(rootDir, "data/district-aliases.json"), "utf8")));

  const langOverrides = LanguageOverrideSchema.parse(
    JSON.parse(readFileSync(resolve(rootDir, "data/languages.json"), "utf8")),
  );

  const models = ModelsRegistrySchema.parse(
    JSON.parse(readFileSync(resolve(rootDir, "data/models.json"), "utf8")),
  ) as unknown as readonly VoiceModelEntry[];

  // Load GeoJSON properties for district metadata & exact 1-to-1 join verification
  const geoRaw = JSON.parse(
    readFileSync(resolve(rootDir, "data/raw/districts-chuche.geojson"), "utf8"),
  ) as {
    features: Array<{
      properties: { DISTRICT: string; HQ: string; PROVINCE: number };
    }>;
  };

  if (geoRaw.features.length !== 77) {
    throw new Error(`Expected 77 district features in GeoJSON, got ${geoRaw.features.length}`);
  }

  const geoByUpper = new Map<string, { district: string; hq: string; province: 1 | 2 | 3 | 4 | 5 | 6 | 7 }>();
  for (const feat of geoRaw.features) {
    const upper = feat.properties.DISTRICT.trim().toUpperCase();
    const prov = feat.properties.PROVINCE;
    if (prov < 1 || prov > 7) {
      throw new Error(`Invalid province ${prov} for ${upper}`);
    }
    if (geoByUpper.has(upper)) {
      throw new Error(`Duplicate district in GeoJSON: ${upper}`);
    }
    geoByUpper.set(upper, {
      district: feat.properties.DISTRICT.trim(),
      hq: feat.properties.HQ.trim(),
      province: prov as 1 | 2 | 3 | 4 | 5 | 6 | 7,
    });
  }

  // Parse national totals (admin0)
  const admin0Raw = parse(readFileSync(resolve(rootDir, "data/raw/census-admin0.csv"), "utf8"), {
    columns: true,
    skip_empty_lines: true,
  }) as unknown[];
  const admin0Rows = admin0Raw.map((row) => CsvRowSchema.parse(row));

  const languages: LanguageMeta[] = [];
  const languageIdSet = new Set<string>();
  let admin0Sum = 0;

  for (const row of admin0Rows) {
    if (languageIdSet.has(row.language_code)) {
      throw new Error(`Duplicate language_code in admin0: ${row.language_code}`);
    }
    languageIdSet.add(row.language_code);
    admin0Sum += row.proportion_value;

    const override = langOverrides[row.language_code];
    const meta: LanguageMeta = {
      id: row.language_code,
      censusName: row.language_name,
      displayName: override?.displayName ?? row.language_name,
      ...(override?.nativeName ? { nativeName: override.nativeName } : {}),
      ...(override?.scriptName ? { scriptName: override.scriptName } : {}),
      ...(override?.script ? { script: override.script } : {}),
      ...(override?.family ? { family: override.family } : {}),
      nationalProportion: row.proportion_value,
      nationalRank: row.language_rank,
    };
    languages.push(meta);
  }

  if (Math.abs(admin0Sum - 1) > 1e-6) {
    throw new Error(`admin0 proportions sum to ${admin0Sum}, expected 1.0`);
  }
  languages.sort((a, b) => a.nationalRank - b.nationalRank || b.nationalProportion - a.nationalProportion);

  // Validate that every model references real censusLanguageIds
  for (const model of models) {
    for (const langId of model.censusLanguageIds) {
      if (!languageIdSet.has(langId)) {
        throw new Error(`Model ${model.id} references unknown census language ID: ${langId}`);
      }
    }
  }

  // Parse district-level observations (admin2)
  const admin2Raw = parse(readFileSync(resolve(rootDir, "data/raw/census-admin2.csv"), "utf8"), {
    columns: true,
    skip_empty_lines: true,
  }) as unknown[];
  const admin2Rows = admin2Raw.map((row) => CsvRowSchema.parse(row));

  const grouped = new Map<
    string,
    {
      id: string;
      name: string;
      rows: Array<{ languageId: string; rank: number; proportion: number }>;
      seenLangs: Set<string>;
      sum: number;
    }
  >();

  for (const row of admin2Rows) {
    if (!languageIdSet.has(row.language_code)) {
      throw new Error(`admin2 row references language not in admin0: ${row.language_code}`);
    }
    let entry = grouped.get(row.location_code);
    if (!entry) {
      entry = {
        id: row.location_code,
        name: row.location_name,
        rows: [],
        seenLangs: new Set(),
        sum: 0,
      };
      grouped.set(row.location_code, entry);
    }
    if (entry.name !== row.location_name) {
      throw new Error(`Inconsistent location_name for ${row.location_code}: ${entry.name} vs ${row.location_name}`);
    }
    if (entry.seenLangs.has(row.language_code)) {
      throw new Error(`Duplicate district-language pair: ${row.location_code} / ${row.language_code}`);
    }
    entry.seenLangs.add(row.language_code);
    entry.sum += row.proportion_value;
    entry.rows.push({
      languageId: row.language_code,
      rank: row.language_rank,
      // Nine digits keep every figure on the site identical and trim 9 KB off every visit.
      proportion: Number(row.proportion_value.toPrecision(9)),
    });
  }

  if (grouped.size !== 77) {
    throw new Error(`Expected 77 districts in admin2 CSV, got ${grouped.size}`);
  }

  const matchedGeo = new Set<string>();
  const usedAliases = new Set<string>();
  const districts: DistrictRecord[] = [];

  for (const entry of grouped.values()) {
    if (Math.abs(entry.sum - 1) > 1e-8) {
      throw new Error(`District ${entry.name} (${entry.id}) proportion sum is ${entry.sum}, expected 1.0 ± 1e-8`);
    }
    const upper = entry.name.trim().toUpperCase();
    const mappedUpper = aliases[upper] ?? upper;
    if (aliases[upper]) {
      usedAliases.add(upper);
    }
    const geo = geoByUpper.get(mappedUpper);
    if (!geo) {
      throw new Error(`Unmatched district between HDX CSV and GeoJSON: "${entry.name}" (mapped "${mappedUpper}")`);
    }
    if (matchedGeo.has(mappedUpper)) {
      throw new Error(`Two HDX districts mapped to the same GeoJSON district: ${mappedUpper}`);
    }
    matchedGeo.add(mappedUpper);

    entry.rows.sort((a, b) => a.rank - b.rank || b.proportion - a.proportion || a.languageId.localeCompare(b.languageId));

    districts.push({
      id: entry.id,
      slug: slugifyDistrict(entry.name),
      name: entry.name,
      geoName: geo.district,
      hq: geo.hq,
      province: geo.province,
      languages: entry.rows,
    });
  }

  if (matchedGeo.size !== 77) {
    throw new Error(`GeoJSON join incomplete: matched ${matchedGeo.size} of 77`);
  }
  for (const aliasKey of Object.keys(aliases)) {
    if (!usedAliases.has(aliasKey)) {
      throw new Error(`Unused district alias in district-aliases.json: ${aliasKey}`);
    }
  }

  districts.sort((a, b) => a.name.localeCompare(b.name));

  return {
    generatedAt: sources.pinnedAt,
    nationalCensusPopulation2021: sources.nationalCensusPopulation2021,
    officialCensusMotherTonguesCount: sources.officialCensusMotherTonguesCount,
    hdxLanguageRowsCount: languages.length,
    districts,
    languages,
    models,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const atlas = compileAtlasData();
  const outDir = resolve(ROOT, "src/generated");
  mkdirSync(outDir, { recursive: true });
  const outPath = resolve(outDir, "atlas.json");
  writeFileSync(outPath, JSON.stringify(atlas));
  console.log(
    `Compiled atlas.json: ${atlas.districts.length} districts, ${atlas.languages.length} languages, ${atlas.models.length} models (${(Buffer.byteLength(JSON.stringify(atlas)) / 1024).toFixed(1)} KB raw)`,
  );
}
