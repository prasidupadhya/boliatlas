import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { buildLanguageLookup, computeDistrictCoverage, computeNationalCoverage, formatPct, getVerifiedLanguageSet } from "../src/coverage.js";
import type { AtlasBundle, MapBundle } from "../src/types.js";

const PAPER = "#F4F2EC";
const STONE = "#DDD9CE";
const CRIMSON = "#C8102E";
const BANDS = [
  STONE, "#DBC3BC", "#D8ACAA", "#D69699", "#D48087",
  "#D16975", "#CF5363", "#CD3D52", "#CA2640", CRIMSON,
] as const;

function bandFill(pct: number): string {
  return BANDS[Math.min(BANDS.length - 1, Math.floor(pct * BANDS.length))] ?? STONE;
}

export function escapeMarkup(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function checkCard(png: Buffer, slug: string): void {
  assert(png.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")), `${slug}: invalid PNG`);
  assert(png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630, `${slug}: incorrect dimensions`);
  assert(png.length <= 125 * 1024, `${slug}: ${png.length} bytes exceeds 125 KB`);
}

function renderMapPanel(
  map: MapBundle,
  districtCoverage: ReadonlyMap<string, number>,
  selectedSlug: string | null,
): string {
  const boxX = 602;
  const boxY = 128;
  const boxW = 542;
  const boxH = 368;
  const scale = Math.min(boxW / map.width, boxH / map.height);
  const tx = boxX + (boxW - map.width * scale) / 2;
  const ty = boxY + (boxH - map.height * scale) / 2;

  const paths = map.districts.map((shape) => {
    if (shape.slug === selectedSlug) return "";
    const fill = selectedSlug ? STONE : bandFill(districtCoverage.get(shape.slug) ?? 0);
    return `<path d="${shape.d}" fill="${fill}" stroke="${PAPER}" stroke-width="${1 / scale}"/>`;
  });

  const selectedShape = selectedSlug ? map.districts.find((s) => s.slug === selectedSlug) : null;
  const highlightRing = selectedShape
    ? `<path d="${selectedShape.d}" fill="${bandFill(districtCoverage.get(selectedShape.slug) ?? 0)}" stroke="#111110" stroke-width="${3 / scale}" stroke-linejoin="round"/>` +
      `<circle cx="${selectedShape.cx}" cy="${selectedShape.cy}" r="${18 / scale}" fill="none" stroke="${CRIMSON}" stroke-width="${2.4 / scale}"/>`
    : "";

  return `<g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)}) scale(${scale.toFixed(4)})">${paths.join("")}${highlightRing}</g>`;
}

export function renderCards(atlas: AtlasBundle, map: MapBundle, dist: string): void {
  const output = resolve(dist, "og");
  mkdirSync(output, { recursive: true });
  const fonts = resolve(import.meta.dirname, "../public/fonts");
  const fontFiles = existsSync(fonts)
    ? readdirSync(fonts)
        .sort()
        .filter((name) => /\.(ttf|otf|woff2?)$/.test(name))
        .map((name) => resolve(fonts, name))
    : [];
  const fallback = [
    ...["Arial", "Arial Bold"].map((name) => `/System/Library/Fonts/Supplemental/${name}.ttf`),
    ...["DejaVuSans", "DejaVuSans-Bold"].map((name) => `/usr/share/fonts/truetype/dejavu/${name}.ttf`),
  ].filter((file) => existsSync(file));
  const font = { fontFiles: [...fontFiles, ...fallback], loadSystemFonts: fallback.length < 2 };

  const national = computeNationalCoverage(atlas, "nepal_lab", "tts").proportion;
  const covered = getVerifiedLanguageSet(atlas.models, "nepal_lab", "tts");
  const languages = buildLanguageLookup(atlas.languages);
  const coverageBySlug = new Map(
    atlas.districts.map((d) => [d.slug, computeDistrictCoverage(d, covered).proportion]),
  );

  for (const district of [null, ...atlas.districts]) {
    const slug = district?.slug ?? "index";
    const result = district && computeDistrictCoverage(district, covered);
    const silent = result?.topSilent;
    const heading = district?.name ?? "Nepal";
    const footer = district
      ? silent
        ? `Top silent language: ${languages.get(silent.languageId)!.displayName} · ${formatPct(silent.proportion)}`
        : "All reported languages covered"
      : `${formatPct(1 - national)} still silent · 77 districts · Census 2021`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
      <rect width="1200" height="630" fill="${PAPER}"/>
      <g fill="#111110" font-family="Plus Jakarta Sans, Helvetica Neue, Arial, DejaVu Sans, sans-serif">
        <path d="M56 96H1144M56 528H1144" stroke="#111110" stroke-opacity="0.14" stroke-width="1.5"/>
        <text x="1144" y="58" text-anchor="end" fill="#5A5852" font-size="18" letter-spacing="3">NEPALI LABS · CENSUS 2021</text>
        <g font-weight="700">
          <text x="56" y="64" font-size="36">BoliAtlas</text>
          <text x="54" y="195" font-size="${heading.length > 12 ? 50 : 68}">${escapeMarkup(heading)}</text>
          <text x="48" y="354" font-size="144">${formatPct(result?.proportion ?? national)}</text>
        </g>
        <g fill="#5A5852" font-size="29">
          <text x="56" y="431">${district ? "covered by a Nepali-lab AI voice" : "of Nepal reports a mother tongue"}</text>
          <text x="56" y="470">${district ? `vs. ${formatPct(national)} nationally` : "with a Nepali-lab AI voice"}</text>
        </g>
        ${renderMapPanel(map, coverageBySlug, district?.slug ?? null)}
        <text x="56" y="588" font-size="26">${escapeMarkup(footer)}</text>
      </g>
    </svg>`;
    const png = new Resvg(svg, { font }).render().asPng();
    checkCard(png, slug);
    writeFileSync(resolve(output, `${slug}.png`), png);
  }
}
