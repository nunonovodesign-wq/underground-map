#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { fetchOsm } from "./lib/osm.mjs";
import { fetchOverture } from "./lib/overture.mjs";
import { mergeVenues } from "./lib/merge.mjs";
import { enrichWithWebsites, readCache, writeCache } from "./lib/web.mjs";
import { loadCurated } from "./lib/curated.mjs";
import * as geocodeMod from "./lib/geocode.mjs";
import { isExcludedVenue } from "../js/classify.mjs";

const COUNTRIES = ["PT"];
const OUT_FILE = "data/venues.json";
const WEB_CACHE_FILE = "data/web-cache.json";
const GEO_CACHE_FILE = "data/geo-cache.json";

async function readPreviousVenues() {
  try {
    const raw = await readFile(OUT_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : (parsed.venues || []);
  } catch {
    return [];
  }
}

async function main() {
  const initGeo = geocodeMod.openGeocoder || geocodeMod.createGeocoder || geocodeMod.default || Object.values(geocodeMod).find((fn) => typeof fn === "function");
  const geo = initGeo ? await initGeo(GEO_CACHE_FILE) : null;
  const curated = await loadCurated("data/curated.json", geo);
  if (geo && typeof geo.save === "function") await geo.save();

  const prevVenues = await readPreviousVenues();

  let osmAll = [];
  for (const country of COUNTRIES) {
    const list = await fetchOsm(country);
    osmAll.push(...list);
  }

  if (osmAll.length === 0) {
    const prevOsm = prevVenues.filter(
      (v) => Array.isArray(v.sources) && v.sources.includes("osm") && !isExcludedVenue(v.name)
    );
    if (prevOsm.length > 0) {
      console.log(`OSM não devolveu nada: a reutilizar ${prevOsm.length} espaços OSM anteriores.`);
      osmAll = prevOsm;
    } else {
      console.log("OSM não devolveu nada e não há cache anterior: a prosseguir com Overture e Curadoria.");
    }
  }

  let overtureAll = [];
  for (const country of COUNTRIES) {
    const list = await fetchOverture(country);
    overtureAll.push(...list);
  }

  let venues = mergeVenues([curated, osmAll, overtureAll]);

  // Funil: mantém espaços exclusivos do Overture se tiverem sinal, presença online ou confiança >= 0.7 (entram como confiança baixa).
  venues = venues.filter(
    (v) =>
      !(
        v.sources.length === 1 &&
        v.sources[0] === "overture" &&
        v.score < 1 &&
        !v.website &&
        !v.instagram &&
        !v.facebook &&
        (v._overtureConfidence || 0) < 0.7
      )
  );

  for (const v of venues) delete v._overtureConfidence;

  const webCache = await readCache(WEB_CACHE_FILE);
  const withSite = venues.filter((v) => v.website);
  await enrichWithWebsites(withSite, { cache: webCache, limit: 150, concurrency: 5 });
  await writeCache(WEB_CACHE_FILE, webCache);

  const payload = {
    updatedAt: new Date().toISOString(),
    count: venues.length,
    venues,
  };

  await writeFile(OUT_FILE, JSON.stringify(payload, null, 2) + "\n", "utf8");
  console.log(`Total final gravado em ${OUT_FILE}: ${venues.length} espaços.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
