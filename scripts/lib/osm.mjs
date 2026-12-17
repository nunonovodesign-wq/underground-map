// Fonte 1: OpenStreetMap (Overpass API).
import { readFile } from "node:fs/promises";
import { CONFIG } from "../../js/config.js";
import { buildQuery, normalize } from "../../js/classify.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function overpass(query) {
  let lastErr;
  for (let round = 0; round < 3; round++) {
    for (const endpoint of CONFIG.overpassEndpoints) {
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "underground-map/0.2 (projeto cultural sem fins lucrativos)",
          },
          body: "data=" + encodeURIComponent(query),
        });
        if (!res.ok) throw new Error(`${endpoint} -> HTTP ${res.status}`);
        return (await res.json()).elements || [];
      } catch (e) {
        lastErr = e;
        console.warn("OSM: falhou:", e.message);
      }
    }
    await sleep(20000 * (round + 1));
  }
  throw lastErr;
}

export async function fetchOsm(countries) {
  // OSM_FIXTURE: ficheiro JSON com elementos Overpass (usado nos testes).
  if (process.env.OSM_FIXTURE) {
    const elements = JSON.parse(await readFile(process.env.OSM_FIXTURE, "utf8"));
    return countries.flatMap((iso) => normalize(elements, iso));
  }
  const all = [];
  for (const iso of countries) {
    console.log(`OSM: a obter ${iso}...`);
    const venues = normalize(await overpass(buildQuery(iso)), iso);
    console.log(`OSM: ${iso} -> ${venues.length} espaços`);
    all.push(...venues);
    await sleep(10000);
  }
  return all;
}
