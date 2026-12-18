// Curadoria à mão (data/curated.json). Tem prioridade sobre todas as outras fontes.
import { readFile } from "node:fs/promises";
import { safeUrl, rate, fold } from "../../js/classify.mjs";
import { geocode } from "./geocode.mjs";

export const slug = (s) => fold(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const KINDS = ["music_venue", "nightclub", "bar", "pub"];
const CONF = ["high", "medium", "low"];

export function venueFromEntry(e, { prefix = "c", extraSource = "curadoria" } = {}) {
  const v = {
    id: `${prefix}-${slug(e.name)}-${slug(e.city || "")}`,
    osm: e.osm || "",
    name: String(e.name || "").slice(0, 120),
    kind: KINDS.includes(e.kind) ? e.kind : "bar",
    status: e.status === "closed" ? "closed" : "active",
    lat: Number.isFinite(e.lat) ? e.lat : null,
    lon: Number.isFinite(e.lon) ? e.lon : null,
    country: String(e.country || "PT").toUpperCase().slice(0, 2),
    city: String(e.city || "").slice(0, 80),
    address: String(e.address || "").slice(0, 200),
    website: safeUrl(e.website),
    instagram: safeUrl(e.instagram),
    facebook: safeUrl(e.facebook),
    hours: "",
    description: "",
    genres: Array.isArray(e.genres) ? e.genres.map(String).slice(0, 8) : [],
    signals: [],
    sources: [extraSource],
    verified: !!e.verified,
    note: String(e.note || "").slice(0, 300),
    confidenceFixed: CONF.includes(e.confidence) ? e.confidence : "medium",
    _curated: true,
  };
  return rate(v);
}

export async function loadCurated(file, geoCache, prevById = new Map()) {
  let list = [];
  try {
    list = JSON.parse(await readFile(file, "utf8"));
  } catch {
    return [];
  }
  const out = [];
  for (const e of list) {
    if (!e || !e.name) continue;
    const v = venueFromEntry(e);
    if (v.lat == null || v.lon == null) {
      let g = await geocode([v.address, v.city, v.country].filter(Boolean).join(", "), v.country, geoCache);
      const old = prevById.get(v.id);
      if (!g && old && Number.isFinite(old.lat)) g = { lat: old.lat, lon: old.lon }; // falhou agora: usa as coordenadas anteriores
      if (!g) {
        console.warn("Curadoria: sem coordenadas, ignorado:", v.name);
        continue;
      }
      v.lat = Math.round(g.lat * 1e6) / 1e6;
      v.lon = Math.round(g.lon * 1e6) / 1e6;
    }
    out.push(v);
  }
  console.log(`Curadoria: ${out.length} espaços`);
  return out;
}
