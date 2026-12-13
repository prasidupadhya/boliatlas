import assert from "node:assert/strict";
import test from "node:test";
import aliases from "../data/district-aliases.json" with { type: "json" };
import { compileAtlasData } from "../scripts/compile-data.js";
import { compileMapBundle } from "../scripts/compile-map.js";
import { validateAll } from "../scripts/validate.js";
import { computeDistrictCoverage, formatPct, getVerifiedLanguageSet } from "../src/coverage.js";

const atlas = compileAtlasData();

test("77 districts join to the northern-extension map with 2,286 observations", async () => {
  const map = await compileMapBundle();
  assert.equal(atlas.districts.length, 77);
  assert.equal(atlas.languages.length, 112);
  assert.equal(atlas.districts.flatMap(district => district.languages).length, 2286);
  assert(map.darchulaNorthLat >= 30.4);
  validateAll(atlas, map);
});

test("all eight district aliases map exactly once", () => {
  assert.equal(Object.keys(aliases).length, 8);
  for (const [name, geoName] of Object.entries(aliases)) {
    const matches = atlas.districts.filter(district => district.name.toUpperCase() === name);
    assert.deepEqual(matches.map(district => district.geoName.toUpperCase()), [geoName]);
  }
});

test("Kathmandu shares and district coverage match the census fixtures", () => {
  const districts = new Map(atlas.districts.map(district => [district.slug, district]));
  const rows = districts.get("kathmandu")!.languages;
  assert.equal(formatPct(rows.find(row => row.languageId === "nepa1254")!.proportion, 2), "61.07%");
  assert.equal(formatPct(rows.find(row => row.languageId === "newa1246")!.proportion, 2), "15.08%");
  const covered = getVerifiedLanguageSet(atlas.models, "nepal_lab");
  for (const [slug, value] of Object.entries({ saptari: "3.4%", siraha: "3.6%", jajarkot: "98.7%" })) {
    assert.equal(formatPct(computeDistrictCoverage(districts.get(slug)!, covered).proportion), value);
  }
});
