// Orquestrador: junta curadoria, OpenStreetMap e Overture Maps, visita os sites
// dos espaços para extrair sinais e grava o ficheiro estático lido pela página.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fetchOsm } from "./lib/osm.mjs";
import { fetchOverture } from "./lib/overture.mjs";
import { loadCurated } from "./lib/curated.mjs";
import { mergeVenues } from "./lib/merge.mjs";
import { enrichWithWebsites, readCache, writeCache } from "./lib/web.mjs";
import { makeGeocoder } from "./lib/geocode.mjs";

const COUNTRY = process.env.COUNTRY || "PT";
const OUT = process.env.OUT_FILE || "data/venues.json";
const CACHE_FILE = process.env.WEB_CACHE || "data/web-cache.json";
const GEO_CACHE = process.env.GEO_CACHE || "data/geo-cache.json";
const SKIP_WEB = process.env.SKIP_WEB === "1";
const SKIP_OVERTURE = process.env.SKIP_OVERTURE === "1";
const LIMIT = Number(process.env.WEB_LIMIT || 500);

async function main() {
  await mkdir(dirname(OUT), { recursive: true });
  let prev = [];
  try {
    prev = JSON.parse(await readFile(OUT, "utf8")).venues || [];
  } catch {}
  const prevById = new Map(prev.map((v) => [v.id, v]));

  const geo = makeGeocoder(GEO_CACHE);
  const curated = await loadCurated("data/curated.json", geo);
  console.log(`Curadoria: ${curated.length} espaços`);

  let osm = await fetchOsm(COUNTRY);
  if (!osm.length) {
    osm = prev.filter((v) => Array.isArray(v.sources) && v.sources.includes("osm"));
    console.warn(`OSM não devolveu nada hoje: a reutilizar ${osm.length} espaços do OSM anteriores.`);
  }

  let overture = [];
  if (!SKIP_OVERTURE) {
    try {
      overture = await fetchOverture(COUNTRY);
      console.log(`Overture: ${overture.length} espaços`);
    } catch (e) {
      console.warn(`Overture: falhou (${e.message}) — a continuar sem ele.`);
    }
  }

  // Ordem de junção: curadoria ganha posição e campos, depois OSM, depois Overture.
  let venues = mergeVenues(curated, osm, overture);
  console.log(`Após junção: ${venues.length} espaços únicos`);

  // Funil: um espaço só do Overture sem qualquer sinal nem contactos web (bar comum) fica de fora.
  venues = venues.filter((v) => !(v.sources.length === 1 && v.sources[0] === "overture" && v.score < 1 && !v.website && !v.instagram && !v.facebook));
  console.log(`Após filtro de confiança: ${venues.length} espaços`);

  // Mantém a data em que cada espaço foi visto pela primeira vez no mapa.
  const today = new Date().toISOString().slice(0, 10);
  for (const v of venues) v.firstSeen = prevById.get(v.id)?.firstSeen || today;

  // Enriquecimento a partir dos sites próprios (lê só páginas públicas e respeita o robots.txt)
  if (!SKIP_WEB) {
    const cache = await readCache(CACHE_FILE);
    await enrichWithWebsites(venues, { cache, limit: LIMIT });
    await writeCache(CACHE_FILE, cache);
  }

  await geo.save();

  // Ordenação determinística para o diff de git ser legível e mínimo.
  venues.sort((a, b) => a.id.localeCompare(b.id));

  const payload = {
    generatedAt: new Date().toISOString(),
    country: COUNTRY,
    count: venues.length,
    venues,
  };
  await writeFile(OUT, JSON.stringify(payload, null, 2) + "\n");
  console.log(`Gravado ${OUT} (${venues.length} espaços)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
