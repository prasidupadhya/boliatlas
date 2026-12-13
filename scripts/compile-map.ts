import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import mapshaper from "mapshaper";
import { compileAtlasData } from "./compile-data.js";
import type { DistrictGeometry, MapBundle } from "../src/types.js";

const ROOT = resolve(import.meta.dirname, "..");

type Position = [number, number];
type Ring = Position[];
type PolygonCoords = Ring[];
type MultiPolygonCoords = PolygonCoords[];

interface GeoFeature {
  properties: { DISTRICT: string; HQ: string; PROVINCE: number };
  geometry:
    | { type: "Polygon"; coordinates: PolygonCoords }
    | { type: "MultiPolygon"; coordinates: MultiPolygonCoords };
}

function getAllRings(geometry: GeoFeature["geometry"]): Ring[] {
  if (geometry.type === "Polygon") {
    return geometry.coordinates;
  }
  const rings: Ring[] = [];
  for (const poly of geometry.coordinates) {
    for (const ring of poly) {
      rings.push(ring);
    }
  }
  return rings;
}

function ringAreaAndCentroid(ring: Ring): { area: number; cx: number; cy: number } {
  let twiceArea = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const p1 = ring[i]!;
    const p2 = ring[i + 1]!;
    const cross = p1[0] * p2[1] - p2[0] * p1[1];
    twiceArea += cross;
    cx += (p1[0] + p2[0]) * cross;
    cy += (p1[1] + p2[1]) * cross;
  }
  const area = Math.abs(twiceArea) / 2;
  if (Math.abs(twiceArea) < 1e-12) {
    const avgX = ring.reduce((s, p) => s + p[0], 0) / ring.length;
    const avgY = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    return { area: 0, cx: avgX, cy: avgY };
  }
  return { area, cx: cx / (3 * twiceArea), cy: cy / (3 * twiceArea) };
}

export async function compileMapBundle(rootDir = ROOT): Promise<MapBundle> {
  const atlas = compileAtlasData(rootDir);
  const rawGeo = readFileSync(resolve(rootDir, "data/raw/districts-chuche.geojson"));

  // Simplify topology jointly so shared district borders remain perfectly watertight
  const output = await mapshaper.applyCommands(
    "-i districts.geojson -simplify visvalingam 8% keep-shapes -o format=geojson precision=0.0005 out.geojson",
    { "districts.geojson": rawGeo },
  );

  const simplifiedBuffer = output["out.geojson"];
  if (!simplifiedBuffer) {
    throw new Error("mapshaper failed to emit out.geojson");
  }

  const fc = JSON.parse(simplifiedBuffer.toString("utf8")) as {
    features: GeoFeature[];
  };

  if (fc.features.length !== 77) {
    throw new Error(`Expected 77 features after simplification, got ${fc.features.length}`);
  }

  // Compute global projected bounds (equirectangular corrected by cos(28.4°N) for Nepal's latitude)
  const COS_LAT = Math.cos((28.4 * Math.PI) / 180);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let darchulaNorthLat = -Infinity;

  for (const feat of fc.features) {
    const isDarchula = feat.properties.DISTRICT.trim().toUpperCase() === "DARCHULA";
    for (const ring of getAllRings(feat.geometry)) {
      for (const [lon, lat] of ring) {
        const px = lon * COS_LAT;
        const py = -lat;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        if (isDarchula && lat > darchulaNorthLat) {
          darchulaNorthLat = lat;
        }
      }
    }
  }

  if (darchulaNorthLat < 30.4) {
    throw new Error(
      `Darchula northernmost latitude (${darchulaNorthLat.toFixed(4)}°N) missing northern Chuche extension (expected ≥30.40°N)`,
    );
  }

  const WIDTH = 1200;
  const PAD = 18;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const scale = (WIDTH - PAD * 2) / spanX;
  const HEIGHT = Math.ceil(spanY * scale + PAD * 2);

  const project = (lon: number, lat: number): [number, number] => [
    Math.round(((lon * COS_LAT - minX) * scale + PAD) * 10) / 10,
    Math.round(((-lat - minY) * scale + PAD) * 10) / 10,
  ];

  const districtByGeoUpper = new Map(atlas.districts.map((d) => [d.geoName.toUpperCase(), d]));
  const districts: DistrictGeometry[] = [];

  for (const feat of fc.features) {
    const geoUpper = feat.properties.DISTRICT.trim().toUpperCase();
    const record = districtByGeoUpper.get(geoUpper);
    if (!record) {
      throw new Error(`Simplified GeoJSON feature has no matching atlas district: ${geoUpper}`);
    }

    const polygons: PolygonCoords[] =
      feat.geometry.type === "Polygon" ? [feat.geometry.coordinates] : feat.geometry.coordinates;

    const pathParts: string[] = [];
    let bestArea = -1;
    let bestCx = 0;
    let bestCy = 0;

    for (const poly of polygons) {
      for (let rIdx = 0; rIdx < poly.length; rIdx += 1) {
        const ring = poly[rIdx]!;
        if (ring.length < 3) continue;
        const projected = ring.map(([lon, lat]) => project(lon, lat));
        if (rIdx === 0) {
          const stats = ringAreaAndCentroid(projected);
          if (stats.area > bestArea) {
            bestArea = stats.area;
            bestCx = stats.cx;
            bestCy = stats.cy;
          }
        }
        const cmd = projected
          .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x},${y}`)
          .join("");
        pathParts.push(`${cmd}Z`);
      }
    }

    const d = pathParts.join("");
    if (!d) {
      throw new Error(`Empty SVG path generated for district ${record.name}`);
    }

    districts.push({
      id: record.id,
      slug: record.slug,
      d,
      cx: Math.round(bestCx * 10) / 10,
      cy: Math.round(bestCy * 10) / 10,
    });
  }

  districts.sort((a, b) => a.slug.localeCompare(b.slug));

  return {
    viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
    width: WIDTH,
    height: HEIGHT,
    darchulaNorthLat: Math.round(darchulaNorthLat * 10000) / 10000,
    districts,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const bundle = await compileMapBundle();
  const outDir = resolve(ROOT, "src/generated");
  mkdirSync(outDir, { recursive: true });
  const json = JSON.stringify(bundle);
  writeFileSync(resolve(outDir, "map.json"), json);
  console.log(
    `Compiled map.json: ${bundle.districts.length} paths, viewBox="${bundle.viewBox}", Darchula N=${bundle.darchulaNorthLat}°N (${(Buffer.byteLength(json) / 1024).toFixed(1)} KB raw)`,
  );
}
