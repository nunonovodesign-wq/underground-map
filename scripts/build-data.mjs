// Orquestrador: junta todas as fontes e escreve data/venues.json.
//   OSM + Overture -> junção -> leitura dos sites -> curadoria + comunidade -> ficheiro final
import { writeFile, mkdir } from "node:fs/promises";
import { CONFIG } from "../js/config.js";
import { fetchOsm } from "./lib/osm.mjs";
import { fetchOverture } from "./lib/overture.mjs";
import { enrichWithWebsites, readCache, writeCache } from "./lib/web.mjs";
import { loadCurated } from "./lib/curated.mjs";
import { loadCommunity } from "./lib/community.mjs";
import { mergeVenues } from "./lib/merge.mjs";
import { loadGeoCache, saveGeoCache } from "./lib/geocode.mjs";

const OUT = process.env.OUT_FILE || "data/venues.json";
const countries = (process.env.COUNTRIES || CONFIG.countries.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
const repo = process.env.GITHUB_REPOSITORY || CONFIG.repo || "";
const webLimit = Number(process.env.WEB_LIMIT ?? 150);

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
  // Não falha: mantém o ficheiro anterior e tenta de novo na próxima execução.
  console.warn("OSM não devolveu nada: a manter o ficheiro anterior (sem alterações).");
  process.exit(0);
}
const overture = process.env.SKIP_OVERTURE ? [] : await fetchOverture(countries);
const curated = await loadCurated("data/curated.json", geo);
const community = await loadCommunity(repo, geo);

let venues = mergeVenues([curated, community, osm, overture]);
console.log(`Junção: ${venues.length} espaços (OSM ${osm.length}, Overture ${overture.length}, curadoria ${curated.length}, comunidade ${community.length})`);

const webCache = await readCache(webFile);
await enrichWithWebsites(venues.filter((v) => v.website), { cache: webCache, limit: webLimit });
await writeCache(webFile, webCache);

// Funil: um espaço só do Overture sem qualquer sinal (bar comum) fica de fora.
const before = venues.length;
venues = venues.filter((v) => !(v.sources.length === 1 && v.sources[0] === "overture" && v.score < 1));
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
