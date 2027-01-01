import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import type { AtlasBundle } from "../src/types.js";

const ROOT = resolve(import.meta.dirname, "..");
const url = z.string().url().startsWith("https://");
const text = z.string().min(1);
const id = z.string().regex(/^[a-z0-9-]+$/);

export const PLATFORMS = ["iphone", "android", "mac", "windows", "linux", "web"] as const;
export type Platform = (typeof PLATFORMS)[number];

const Script = z
  .object({
    id,
    name: text,
    note: text,
    /** Census language whose speakers are counted in the section note. */
    languageId: text.optional(),
    /** Outline of the script's letter for the "k" sound, in a 100 by 100 box. */
    letter: z.string().regex(/^M[\d.,\sA-Z-]+Z$/),
  })
  .strict();

const Tool = z
  .object({
    id,
    name: text,
    by: text,
    note: text,
    links: z.array(z.object({ on: z.array(z.enum(PLATFORMS)).nonempty(), url, label: text.optional() }).strict()).nonempty(),
    source: url.optional(),
    icon: id.optional(),
    /** Place at the top of its section, ahead of the usual order: 1 is first. */
    pin: z.number().int().positive().optional(),
    ads: z.literal(true).optional(),
    extras: z.literal(true).optional(),
    online: z.literal(true).optional(),
  })
  .strict();

/** The script is missing when one keyboard covers many of Nepal's languages. */
const Keyboard = Tool.extend({ script: id.optional() });

const KeyboardsSchema = z
  .object({ checkedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), scripts: z.array(Script).nonempty(), keyboards: z.array(Keyboard).nonempty(), tools: z.array(Tool).nonempty() })
  .strict();

export type KeyboardScript = Omit<z.infer<typeof Script>, "languageId"> & { speakers: number | null };
export type KeyboardEntry = Omit<z.infer<typeof Keyboard>, "icon"> & { icon: string | null; on: readonly Platform[] };
export interface Keyboards {
  checkedAt: string;
  scripts: readonly KeyboardScript[];
  keyboards: readonly KeyboardEntry[];
  /** Fonts and converters: they help write a script, but you do not type with them in other apps. */
  tools: readonly KeyboardEntry[];
}

/** Reads data/keyboards.json, checks every picture is present, and sorts: pinned, then most devices, then the layouts that need the Keyman app. */
export function compileKeyboards(atlas: AtlasBundle, rootDir = ROOT): Keyboards {
  const raw = KeyboardsSchema.parse(JSON.parse(readFileSync(resolve(rootDir, "data/keyboards.json"), "utf8")));
  const pictures = resolve(rootDir, "public/images/keyboards");
  const scripts = new Set(raw.scripts.map((s) => s.id));
  const shares = new Map(atlas.languages.map((l) => [l.id, l.nationalProportion]));
  const used = new Set<string>();
  const seen = new Set<string>();

  const compile = (k: z.infer<typeof Keyboard>): KeyboardEntry => {
    if (seen.has(k.id)) throw new Error(`Duplicate keyboard: ${k.id}`);
    seen.add(k.id);
    if (k.script !== undefined && !scripts.has(k.script)) throw new Error(`${k.id} names an unknown script: ${k.script}`);
    if (!existsSync(resolve(pictures, `${k.id}.webp`))) throw new Error(`${k.id} has no picture`);
    const icon = `${k.icon ?? k.id}-icon`;
    const hasIcon = existsSync(resolve(pictures, `${icon}.webp`));
    if (k.icon !== undefined && !hasIcon) throw new Error(`${k.id} names a missing icon: ${k.icon}`);
    used.add(`${k.id}.webp`).add(`${icon}.webp`);
    const on = new Set(k.links.flatMap((l) => l.on));
    return { ...k, icon: hasIcon ? icon : null, on: PLATFORMS.filter((p) => on.has(p)) };
  };
  const keyboards = raw.keyboards.map(compile);
  const tools = raw.tools.map(compile);
  for (const file of readdirSync(pictures)) {
    if (!used.has(file)) throw new Error(`Unused keyboard picture: ${file}`);
  }
  const needsKeyman = (k: KeyboardEntry): number => Number(k.icon === "keyman-icon");
  keyboards.sort(
    (a, b) => (a.pin ?? 99) - (b.pin ?? 99) || needsKeyman(a) - needsKeyman(b) || b.on.length - a.on.length || a.name.localeCompare(b.name, "en"),
  );

  return {
    checkedAt: raw.checkedAt,
    keyboards,
    tools,
    scripts: raw.scripts.map(({ languageId, ...s }) => {
      const share = languageId === undefined ? null : shares.get(languageId);
      if (share === undefined) throw new Error(`${s.id} names an unknown language: ${languageId}`);
      return { ...s, speakers: share === null ? null : share * atlas.nationalCensusPopulation2021 };
    }),
  };
}
