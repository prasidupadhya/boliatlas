import type { LanguageMeta, VoiceModelEntry } from "./types.js";

export const REPO_URL = "https://github.com/prasidupadhya/boliatlas";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12-20" -> "20 December 2026", without Date parsing so no time zone can shift the day. */
export function formatDay(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** The day the newest model entry was checked. */
export function latestCheck(models: readonly VoiceModelEntry[]): string {
  return models.reduce((latest, m) => (m.verifiedAt > latest ? m.verifiedAt : latest), "");
}

/** "Nepal Bhasa (Kathmandu Valley Newari)" → main "Nepal Bhasa", qualifier "Kathmandu Valley Newari". */
export function splitName(lang: LanguageMeta): Readonly<{ main: string; qualifier: string | null }> {
  if (lang.id === "Unknown") return { main: "Not stated", qualifier: null };
  const m = /^(.*?)\s*\((.+)\)$/.exec(lang.displayName);
  return m === null ? { main: lang.displayName, qualifier: null } : { main: m[1] ?? "", qualifier: m[2] ?? null };
}
