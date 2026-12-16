// Descarrega espaços do OpenStreetMap (Overpass API) e grava data/venues.json.
// Uso:  node scripts/fetch-osm.mjs            (países definidos em js/config.js)
//       node scripts/fetch-osm.mjs PT ES FR   (países à escolha)
import { readFile, writeFile } from "node:fs/promises";
import { CONFIG } from "../js/config.js";
import { buildQuery, normalize } from "../js/classify.mjs";

const OUT = new URL("../data/venues.json", import.meta.url);
const countries = process.argv.length > 2 ? process.argv.slice(2).map((c) => c.toUpperCase()) : CONFIG.countries;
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
            "User-Agent": "underground-map/0.1 (projeto cultural sem fins lucrativos)",
          },
          body: "data=" + encodeURIComponent(query),
        });
        if (!res.ok) throw new Error(`${endpoint} -> HTTP ${res.status}`);
        return (await res.json()).elements || [];
      } catch (e) {
        lastErr = e;
        console.warn("Falhou:", e.message);
      }
    }
    await sleep(20000 * (round + 1));
  }
  throw lastErr;
}

const all = [];
for (const iso of countries) {
  console.log(`A obter ${iso}...`);
  const elements = await overpass(buildQuery(iso));
  const venues = normalize(elements, iso);
  console.log(`  ${venues.length} espaços (${venues.filter((v) => v.confidence !== "low").length} com confiança média/alta)`);
  all.push(...venues);
  await sleep(10000); // respeitar o serviço público
}

if (all.length === 0) {
  console.error("Nenhum espaço obtido; o ficheiro existente não foi alterado.");
  process.exit(1);
}

all.sort((a, b) => a.id.localeCompare(b.id));

let previous = [];
try {
  previous = JSON.parse(await readFile(OUT, "utf8")).venues || [];
} catch {}
if (JSON.stringify(previous) === JSON.stringify(all)) {
  console.log("Sem alterações.");
} else {
  const data = { generated: new Date().toISOString(), countries, count: all.length, venues: all };
  await writeFile(OUT, JSON.stringify(data) + "\n");
  console.log(`Gravado: ${all.length} espaços.`);
}
