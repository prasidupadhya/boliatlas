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
import { KeyboardsPage } from "../src/keyboards-page.js";
import { CreditsPage, NotFoundPage } from "../src/pages.js";
import { latestCheck } from "../src/site.js";
import { compileCredits } from "./compile-credits.js";
import { compileAtlasData } from "./compile-data.js";
import { compileKeyboards } from "./compile-keyboards.js";
import { compileMapBundle } from "./compile-map.js";
import { checkCard, escapeMarkup, renderCards, renderKeyboardsCard } from "./render-cards.js";
import { scanForSecrets, validateAll } from "./validate.js";

const root = resolve(import.meta.dirname, "..");
const dist = resolve(root, "dist");
const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || process.env.VERCEL_URL?.trim();
const site = new URL(process.env.SITE_URL?.trim() || (vercelHost ? `https://${vercelHost}` : "https://boliatlas.vercel.app"));
assert(["https:", "http:"].includes(site.protocol), "Expected HTTP(S) SITE_URL");
const siteUrl = site.origin;
const token = process.env.CF_WEB_ANALYTICS_TOKEN?.trim();
const beacon = token ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon="${escapeMarkup(JSON.stringify({ token }))}"></script>` : "";
const atlas = compileAtlasData();
const credits = compileCredits(atlas.models);
const keyboards = compileKeyboards(atlas);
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
  entryPoints: { app: "src/client.tsx", style: "src/style.css", pages: "src/pages.css" },
  outdir: assets,
  entryNames: "[name].[hash]",
  bundle: true,
  minify: true,
  format: "esm",
  jsx: "automatic",
  jsxImportSource: "preact",
  splitting: true,
  external: ["/fonts/*", "/images/*"],
  write: false,
});
mkdirSync(assets, { recursive: true });
for (const file of bundle.outputFiles) writeFileSync(file.path, file.contents);
const script = bundle.outputFiles.find(file => basename(file.path).startsWith("app.") && file.path.endsWith(".js"))!;
const lazy = bundle.outputFiles.filter(file => file !== script && file.path.endsWith(".js"));
const css = (name: string) => bundle.outputFiles.find(file => basename(file.path).startsWith(`${name}.`) && file.path.endsWith(".css"))!;
const style = css("style");
const pagesStyle = css("pages");
renderCards(atlas, map, dist);
renderKeyboardsCard(keyboards, dist);

const national = computeNationalCoverage(atlas, "nepal_lab");
const covered = getVerifiedLanguageSet(atlas.models, "nepal_lab");
const languages = buildLanguageLookup(atlas.languages);
/** Fetches a page while its link is being pointed at or pressed, so the change to it starts at once. */
const nextPage = `<script type="speculationrules">${JSON.stringify({ prefetch: [{ urls: ["/", "/keyboards", "/credits"], eagerness: "moderate" }] })}</script>`;
/** Turns on the fade between pages. It is in the page because browsers skip the fade if this arrives late, in a stylesheet. */
const fade = "<style>@media (prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}</style>";
interface PageMeta { title: string; description: string; canonical: string; image: string; head: string; body: string }

function document(page: PageMeta): string {
  const title = escapeMarkup(page.title);
  const description = escapeMarkup(page.description);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#F4F2EC">
<title>${title}</title><meta name="description" content="${description}"><link rel="canonical" href="${page.canonical}">
<meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}">
<meta property="og:url" content="${page.canonical}"><meta property="og:image" content="${page.image}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${description}"><meta name="twitter:image" content="${page.image}">
<link rel="icon" type="image/svg+xml" href="/favicon.svg?v=${faviconHash}"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=${faviconHash}"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=${faviconHash}">${fade}<link rel="preload" href="/fonts/sans.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/assets/${basename(style.path)}">${page.head}${nextPage}${beacon}</head>
<body>${page.body}</body></html>`;
}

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
  const title = district === null
    ? "BoliAtlas — Nepal's Voice Atlas"
    : `${district.name} — ${share} covered · BoliAtlas`;
  const description = district
    ? `${share} of ${district.name} reports a mother tongue with Nepali-lab speech AI (TTS and STT).${silent ? ` ${languages.get(silent.languageId)!.displayName} (${formatPct(silent.proportion)}) is still silent.` : ""} Census 2021.`
    : `${share} of Nepal reports a mother tongue with Nepali-lab speech AI (TTS and STT). Explore TTS and speech recognition coverage in all 77 districts using Census 2021.`;
  titles.add(title);
  images.add(image);
  const markup = render(h(App, { atlas, map, initialDistrictSlug: slug, siteUrl }));
  const html = document({
    title, description, canonical, image,
    head: `<script type="module" src="/assets/${basename(script.path)}"></script><link rel="prefetch" href="/assets/${basename(pagesStyle.path)}" as="style">`,
    body: `<div id="app" data-district-slug="${slug ?? ""}" data-site-url="${siteUrl}">${markup}</div>`,
  });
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

const pagesHead = `<link rel="stylesheet" href="/assets/${basename(pagesStyle.path)}">`;
mkdirSync(resolve(dist, "credits"));
writeFileSync(resolve(dist, "credits/index.html"), document({
  title: "Sources & credits · BoliAtlas",
  description: "Every lab, author, dataset, base model, typeface and tool behind BoliAtlas, each linked to its original source.",
  canonical: `${siteUrl}/credits`,
  image: `${siteUrl}/og/index.png`,
  head: pagesHead,
  body: render(h(CreditsPage, { models: atlas.models, credits })),
}));
mkdirSync(resolve(dist, "keyboards"));
writeFileSync(resolve(dist, "keyboards/index.html"), document({
  title: "Keyboards for Nepal's languages · BoliAtlas",
  description: `${keyboards.keyboards.length} keyboards for Nepali, Nepal Bhasa, Limbu, Bantawa, Sunuwar, Maithili and more, on iPhone, Android, Mac, Windows, Linux and the web, plus fonts and converters.`,
  canonical: `${siteUrl}/keyboards`,
  image: `${siteUrl}/og/keyboards.png`,
  head: pagesHead,
  body: render(h(KeyboardsPage, { data: keyboards })),
}));
writeFileSync(resolve(dist, "404.html"), document({
  title: "Page not found · BoliAtlas",
  description: "There is no page at this address.",
  canonical: `${siteUrl}/`,
  image: `${siteUrl}/og/index.png`,
  head: `<meta name="robots" content="noindex">${pagesHead}`,
  body: render(h(NotFoundPage, {})),
}));
const routes = ["/", "/keyboards", "/credits", ...atlas.districts.map(district => `/${district.slug}`)];
writeFileSync(resolve(dist, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${routes.map(route => `<url><loc>${siteUrl}${route}</loc><lastmod>${latestCheck(atlas.models)}</lastmod></url>`).join("\n")}
</urlset>
`);
writeFileSync(resolve(dist, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`);

const files = readdirSync(dist, { recursive: true, encoding: "utf8" });
assert.equal(files.filter(file => file.endsWith(".html")).length, 81);
assert.equal(files.filter(file => /^og[/\\].+\.png$/.test(file)).length, 79);
assert.equal(titles.size, 78);
assert.equal(images.size, 78);
scanForSecrets(dist);
const cssSize = gzipSync(style.contents).length;
const js = gzipSync(script.contents).length;
const total = largestHtml + cssSize + js;
for (const chunk of lazy) console.log(`Lazy ${basename(chunk.path)}: ${gzipSync(chunk.contents).length} gzip bytes.`);
const fontPaths = new Set(Array.from(style.text.matchAll(/url\(["']?\/(fonts\/[^"')]+)["']?\)/g), match => match[1]!));
const fonts = [...fontPaths].reduce((sum, path) => sum + statSync(resolve(dist, path)).size, 0);
console.log(`78 routes, 78 cards. Gzip bytes: HTML ${largestHtml} (${largestRoute}, largest), CSS ${cssSize}, JS including data ${js}, total ${total}/${145 * 1024}.`);
console.log(`CSS-referenced fonts (${fontPaths.size} files): ${fonts}/${90 * 1024} bytes.`);
assert(total <= 145 * 1024, "Combined initial gzip budget exceeded");
assert(fonts <= 90 * 1024, "Initial font budget exceeded");
