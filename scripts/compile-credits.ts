import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import type { VoiceModelEntry } from "../src/types.js";

const ROOT = resolve(import.meta.dirname, "..");
const url = z.string().url().startsWith("https://");
const text = z.string().min(1);

const Work = z.object({ name: text, by: text, url }).strict();
const Tool = Work.extend({ license: text, use: text }).strict();
const Foundation = Work.extend({ usedBy: z.array(text).nonempty() }).strict();

const CreditsSchema = z
  .object({
    checkedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    labs: z.record(z.object({ url: url.optional(), people: text.optional(), paper: url.optional() }).strict()),
    data: z.array(Tool),
    models: z.array(Foundation),
    datasets: z.array(Foundation),
    tools: z.array(Tool),
  })
  .strict();

export type Credits = z.infer<typeof CreditsSchema>;

/** Reads data/credits.json and rejects any lab or model that is not in the registry. */
export function compileCredits(models: readonly VoiceModelEntry[], rootDir = ROOT): Credits {
  const credits = CreditsSchema.parse(JSON.parse(readFileSync(resolve(rootDir, "data/credits.json"), "utf8")));
  const labs = new Set(models.map((m) => m.lab));
  const ids = new Set(models.map((m) => m.id));
  for (const lab of Object.keys(credits.labs)) {
    if (!labs.has(lab)) throw new Error(`Credits name an unknown lab: ${lab}`);
  }
  for (const work of [...credits.models, ...credits.datasets]) {
    for (const id of work.usedBy) {
      if (!ids.has(id)) throw new Error(`${work.name} credits an unknown model: ${id}`);
    }
  }
  return credits;
}
