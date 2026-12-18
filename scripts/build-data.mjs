// Orquestrador: junta todas as fontes e escreve data/venues.json.
//   OSM + Overture -> junção -> leitura dos sites -> curadoria + comunidade -> ficheiro final
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { CONFIG } from "../js/config.js";
import { fetchOsm } from "./lib/osm.mjs";
import { fetchOverture } from "./lib/overture.mjs";
import { enrichWithWebsites, readCache, writeCache } from "./lib/web.mjs";
import { loadCurated } from "./lib/curated.mjs";
import { mergeVenues } from "./lib/merge.mjs";
import { loadGeoCache, saveGeoCache } from "./lib/geocode.mjs";

const OUT = process.env.OUT_FILE || "data/venues.json";
const countries = (process.env.COUNTRIES || CONFIG.countries.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
const repo = process.env.GITHUB_REPOSITORY || CONFIG.repo || "";
const webLimit = Number(process.env.WEB_LIMIT ?? 500);

await mkdir("data", { recursive: true });
const geoFile = "data/geocode-cache.json";
const webFile = "data/web-cache.json";
const geo = await loadGeoCache(geoFile);

let osm = [];
try {
  osm = await fetchOsm(countries);
} catch (e) {
  console.warn("OSM indisponível (servidores Overpass sobrecarregados):", String(e.message || e).slice(0, 300));
}
if (!osm.length && !process.env.ALLOW_EMPTY) {
  try {
    const prev = JSON.parse(await readFile(OUT, "utf8"));
    const prevOsm = (prev.venues || []).filter((v) => Array.isArray(v.sources) && v.sources.includes("osm"));
    if (prevOsm.length) {
      console.warn(`OSM não devolveu nada: a reutilizar ${prevOsm.length} espaços OSM anteriores.`);
      osm = prevOsm;
    } else {
      console.warn("OSM não devolveu nada e não há cache anterior: a prosseguir com Overture e Curadoria.");
    }
  } catch {
    console.warn("OSM não devolveu nada: a prosseguir com Overture e Curadoria.");
  }
}
const overture = process.env.SKIP_OVERTURE ? [] : await fetchOverture(countries);
const curated = await loadCurated("data/curated.json", geo);
const community = [];

let venues = mergeVenues([curated, community, osm, overture]);
console.log(`Junção: ${venues.length} espaços (OSM ${osm.length}, Overture ${overture.length}, curadoria ${curated.length}, comunidade ${community.length})`);

const webCache = await readCache(webFile);
await enrichWithWebsites(venues.filter((v) => v.website), { cache: webCache, limit: webLimit });
await writeCache(webFile, webCache);

// Funil: um espaço só do Overture sem qualquer sinal nem presença online fica de fora.
const before = venues.length;
venues = venues.filter(
  (v) =>
    !(
      v.sources.length === 1 &&
      v.sources[0] === "overture" &&
      v.score < 1 &&
      !v.website &&
      !v.instagram &&
      !v.facebook
    )
);
console.log(`Funil: ${before - venues.length} bares comuns sem sinais ficaram de fora`);

for (const v of venues) {
  delete v._overtureConfidence;
  delete v._curated;
  delete v.confidenceFixed;
}
venues.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "pt"));

await saveGeoCache(geoFile, geo);
await writeFile(OUT, JSON.stringify({ generated: new Date().toISOString(), countries, count: venues.length, venues }) + "\n");
console.log(`Escrito ${OUT}: ${venues.length} espaços`);
