import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { Resvg } from "@resvg/resvg-js";
import { build } from "esbuild";
import { h } from "preact";
import render from "preact-render-to-string";
import { App } from "../src/App.js";
import { buildLanguageLookup, computeDistrictCoverage, computeNationalCoverage, formatPct, getVerifiedLanguageSet } from "../src/coverage.js";
import { compileAtlasData } from "./compile-data.js";
import { compileMapBundle } from "./compile-map.js";
import { checkCard, escapeMarkup, renderCards } from "./render-cards.js";
import { scanForSecrets, validateAll } from "./validate.js";

const root = resolve(import.meta.dirname, "..");
const dist = resolve(root, "dist");
const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || process.env.VERCEL_URL?.trim();
const site = new URL(process.env.SITE_URL?.trim() || (vercelHost ? `https://${vercelHost}` : "https://boliatlas.pages.dev"));
assert(["https:", "http:"].includes(site.protocol), "Expected HTTP(S) SITE_URL");
const siteUrl = site.origin;
const token = process.env.CF_WEB_ANALYTICS_TOKEN?.trim();
const beacon = token ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon="${escapeMarkup(JSON.stringify({ token }))}"></script>` : "";
const atlas = compileAtlasData();
const map = await compileMapBundle();
const generated = resolve(root, "src/generated");
mkdirSync(generated, { recursive: true });
writeFileSync(resolve(generated, "atlas.json"), JSON.stringify(atlas));
writeFileSync(resolve(generated, "map.json"), JSON.stringify(map));
validateAll(atlas, map);

rmSync(dist, { recursive: true, force: true });
cpSync(resolve(root, "public"), dist, { recursive: true });
const faviconSvg = readFileSync(resolve(root, "public/favicon.svg"), "utf8");
const faviconHash = createHash("sha256").update(faviconSvg).digest("hex").slice(0, 8);
writeFileSync(resolve(dist, "favicon-32.png"), new Resvg(faviconSvg, { fitTo: { mode: "width", value: 32 } }).render().asPng());
writeFileSync(resolve(dist, "apple-touch-icon.png"), new Resvg(faviconSvg, { fitTo: { mode: "width", value: 180 } }).render().asPng());
const assets = resolve(dist, "assets");
const bundle = await build({
  absWorkingDir: root,
  entryPoints: { app: "src/client.tsx", style: "src/style.css" },
  outdir: assets,
  entryNames: "[name].[hash]",
  bundle: true,
  minify: true,
  format: "esm",
  jsx: "automatic",
  jsxImportSource: "preact",
  splitting: true,
  external: ["/fonts/*"],
  write: false,
});
mkdirSync(assets, { recursive: true });
for (const file of bundle.outputFiles) writeFileSync(file.path, file.contents);
const script = bundle.outputFiles.find(file => basename(file.path).startsWith("app.") && file.path.endsWith(".js"))!;
const lazy = bundle.outputFiles.filter(file => file !== script && file.path.endsWith(".js"));
const style = bundle.outputFiles.find(file => file.path.endsWith(".css"))!;
renderCards(atlas, map, dist);

const national = computeNationalCoverage(atlas, "nepal_lab");
const covered = getVerifiedLanguageSet(atlas.models, "nepal_lab");
const languages = buildLanguageLookup(atlas.languages);
const titles = new Set<string>();
const images = new Set<string>();
let largestHtml = 0;
let largestRoute = "";
for (const district of [null, ...atlas.districts]) {
  const slug = district?.slug ?? null;
  const route = `/${slug ?? ""}`;
  const canonical = siteUrl + route;
  const image = `${siteUrl}/og/${slug ?? "index"}.png`;
  const coverage = district && computeDistrictCoverage(district, covered);
  const share = formatPct(coverage?.proportion ?? national.proportion);
  const silent = coverage?.topSilent;
  const title = escapeMarkup(
    district === null
      ? "BoliAtlas — Nepal's Voice Atlas"
      : `${district.name} — ${share} covered · BoliAtlas`,
  );
  const description = escapeMarkup(district
    ? `${share} of ${district.name} reports a mother tongue with Nepali-lab speech AI (TTS and STT).${silent ? ` ${languages.get(silent.languageId)!.displayName} (${formatPct(silent.proportion)}) is still silent.` : ""} Census 2021.`
    : `${share} of Nepal reports a mother tongue with Nepali-lab speech AI (TTS and STT). Explore TTS and speech recognition coverage in all 77 districts using Census 2021.`);
  titles.add(title);
  images.add(image);
  const markup = render(h(App, { atlas, map, initialDistrictSlug: slug, siteUrl }));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#F4F2EC">
<title>${title}</title><meta name="description" content="${description}"><link rel="canonical" href="${canonical}">
<meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}">
<meta property="og:url" content="${canonical}"><meta property="og:image" content="${image}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${description}"><meta name="twitter:image" content="${image}">
<link rel="icon" type="image/svg+xml" href="/favicon.svg?v=${faviconHash}"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=${faviconHash}"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=${faviconHash}"><link rel="stylesheet" href="/assets/${basename(style.path)}"><script type="module" src="/assets/${basename(script.path)}"></script>${beacon}</head>
<body><div id="app" data-district-slug="${slug ?? ""}" data-site-url="${siteUrl}">${markup}</div></body></html>`;
  const directory = resolve(dist, slug ?? "");
  mkdirSync(directory, { recursive: true });
  writeFileSync(resolve(directory, "index.html"), html);
  checkCard(readFileSync(resolve(dist, `og/${slug ?? "index"}.png`)), route);
  const size = gzipSync(html).length;
  if (size > largestHtml) {
    largestHtml = size;
    largestRoute = route;
  }
}

const files = readdirSync(dist, { recursive: true, encoding: "utf8" });
assert.equal(files.filter(file => file.endsWith(".html")).length, 78);
assert.equal(files.filter(file => /^og[/\\].+\.png$/.test(file)).length, 78);
assert.equal(titles.size, 78);
assert.equal(images.size, 78);
scanForSecrets(dist);
const css = gzipSync(style.contents).length;
const js = gzipSync(script.contents).length;
const total = largestHtml + css + js;
for (const chunk of lazy) console.log(`Lazy ${basename(chunk.path)}: ${gzipSync(chunk.contents).length} gzip bytes.`);
const fontPaths = new Set(Array.from(style.text.matchAll(/url\(["']?\/(fonts\/[^"')]+)["']?\)/g), match => match[1]!));
const fonts = [...fontPaths].reduce((sum, path) => sum + statSync(resolve(dist, path)).size, 0);
console.log(`78 routes, 78 cards. Gzip bytes: HTML ${largestHtml} (${largestRoute}, largest), CSS ${css}, JS including data ${js}, total ${total}/${145 * 1024}.`);
console.log(`CSS-referenced fonts (${fontPaths.size} files): ${fonts}/${90 * 1024} bytes.`);
assert(total <= 145 * 1024, "Combined initial gzip budget exceeded");
assert(fonts <= 90 * 1024, "Initial font budget exceeded");
