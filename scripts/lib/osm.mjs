// Fonte 1: OpenStreetMap (Overpass API). O país é pedido aos bocados (mosaicos), porque
// um pedido único e gigante falha muitas vezes nos servidores públicos.
import { readFile } from "node:fs/promises";
import { CONFIG } from "../../js/config.js";
import { buildQuery, buildPlacesQuery, normalize } from "../../js/classify.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ENDPOINTS = process.env.OVERPASS_ENDPOINTS ? process.env.OVERPASS_ENDPOINTS.split(",") : CONFIG.overpassEndpoints;
const PAUSE = Number(process.env.OSM_PAUSE_MS ?? 2000);
const ROUNDS = Number(process.env.OSM_ROUNDS ?? 2);
const BUDGET_MS = Number(process.env.OSM_BUDGET_MIN ?? 32) * 60000; // depois disto fica-se com o que já veio

// Grelha de blocos pequenos: cada pedido fica leve para o servidor (os pedidos grandes falham muito).
function grid(south, north, offsets) {
  const lats = offsets.map((o) => Math.round((south + o) * 100) / 100).concat(north);
  const lons = [-9.6, -8.5, -7.3, -6.1];
  const out = [];
  for (let i = 0; i < lats.length - 1; i++) for (let j = 0; j < lons.length - 1; j++) out.push([lats[i], lons[j], lats[i + 1], lons[j + 1]]);
  return out;
}

// [sul, oeste, norte, este]
const BOXES = {
  PT: [...grid(36.9, 42.2, [0, 0.8, 1.55, 2.3, 3.0, 3.7, 4.3]), [32.3, -17.4, 33.2, -16.2], [36.8, -31.5, 39.8, -24.9]],
  ES: [[35.9, -9.4, 39.0, -5.0], [35.9, -5.0, 39.0, 0.0], [35.9, 0.0, 39.0, 4.5], [39.0, -9.4, 42.0, -5.0], [39.0, -5.0, 42.0, 0.0], [39.0, 0.0, 42.0, 4.5], [42.0, -9.4, 43.9, -3.0], [42.0, -3.0, 43.9, 4.5], [27.4, -18.5, 29.5, -13.2]],
  FR: [[41.2, -5.3, 44.0, 0.0], [41.2, 0.0, 44.0, 9.7], [44.0, -5.3, 46.5, 0.0], [44.0, 0.0, 46.5, 9.7], [46.5, -5.3, 49.0, 0.0], [46.5, 0.0, 49.0, 9.7], [49.0, -5.3, 51.2, 8.3]],
  DE: [[47.2, 5.8, 49.5, 10.5], [47.2, 10.5, 49.5, 15.1], [49.5, 5.8, 51.5, 10.5], [49.5, 10.5, 51.5, 15.1], [51.5, 5.8, 55.1, 10.5], [51.5, 10.5, 55.1, 15.1]],
  GB: [[49.8, -8.7, 52.5, -2.0], [49.8, -2.0, 52.5, 1.9], [52.5, -8.7, 55.0, -2.0], [52.5, -2.0, 55.0, 1.9], [55.0, -8.7, 58.0, -1.0], [58.0, -8.7, 60.9, 0.0]],
};

let DEADLINE = Infinity;
async function overpass(query, label) {
  let lastErr;
  for (let round = 0; round < ROUNDS; round++) {
    for (const endpoint of ENDPOINTS) {
      if (Date.now() > DEADLINE) throw lastErr || new Error("tempo esgotado");
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "underground-map/0.3 (projeto cultural sem fins lucrativos)" },
          body: "data=" + encodeURIComponent(query),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = await res.json();
        if (j.remark && /error|timed out|out of memory/i.test(j.remark) && !(j.elements || []).length) throw new Error(`remark: ${String(j.remark).slice(0, 80)}`);
        return j.elements || [];
      } catch (e) {
        lastErr = e;
        console.warn(`OSM ${label}: falhou em ${new URL(endpoint).host}: ${e.message}`);
        await sleep(PAUSE);
      }
    }
    if (round < ROUNDS - 1) await sleep(Math.min(60000, 8000 * (round + 1)) * (PAUSE ? 1 : 0));
  }
  throw lastErr;
}

// Devolve { venues, complete }: complete=false se algum pedaço falhou (o chamador completa com a execução anterior).
export async function fetchOsm(countries) {
  if (process.env.OSM_FIXTURE) {
    const elements = JSON.parse(await readFile(process.env.OSM_FIXTURE, "utf8"));
    const nv = countries.map((iso) => normalize(elements, iso));
    const venues = nv.flat();
    venues.places = nv.flatMap((x) => x.places || []);
    venues.complete = true;
    return venues;
  }
  const all = [];
  let complete = true;
  DEADLINE = Date.now() + BUDGET_MS;
  for (const iso of countries) {
    console.log(`OSM: a obter ${iso}...`);
    const byKey = new Map();
    const add = (els) => els.forEach((e) => byKey.set(`${e.type}/${e.id}`, e));
    try { add(await overpass(buildPlacesQuery(iso), `${iso} cidades`)); } catch (e) { complete = false; console.warn("OSM: sem lista de cidades:", e.message); }
    const tiles = BOXES[iso] || [[-90, -180, 90, 180]];
    let failedTiles = [];
    const run = async (i, box) => {
      await sleep(PAUSE);
      try {
        const els = await overpass(buildQuery(iso, box), `${iso} bloco ${i + 1}/${tiles.length}`);
        add(els);
        console.log(`OSM: ${iso} bloco ${i + 1}/${tiles.length}: ${els.length} elementos`);
        return true;
      } catch (e) {
        console.warn(`OSM: ${iso} bloco ${i + 1}/${tiles.length} falhou: ${e.message}`);
        return false;
      }
    };
    for (const [i, box] of tiles.entries()) if (!(await run(i, box))) failedTiles.push(i);
    // Mais passagens: os servidores públicos recuperam ao fim de um ou dois minutos.
    for (const wait of [60000, 120000]) {
      if (!failedTiles.length || Date.now() + wait > DEADLINE || !PAUSE) break;
      console.log(`OSM: ${failedTiles.length} blocos falharam; nova tentativa daqui a ${wait / 1000} s`);
      await sleep(wait);
      const again = [];
      for (const i of failedTiles) if (!(await run(i, tiles[i]))) again.push(i);
      failedTiles = again;
    }
    const failed = failedTiles.length;
    if (failed) complete = false;
    const venues = normalize([...byKey.values()], iso);
    (all.places ||= []).push(...(venues.places || []));
    console.log(`OSM: ${iso} -> ${venues.length} espaços (${failed} de ${tiles.length} blocos falharam)`);
    all.push(...venues);
  }
  all.complete = complete;
  return all;
}
