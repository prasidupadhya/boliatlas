import type { VoiceModelEntry } from "./types.js";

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
