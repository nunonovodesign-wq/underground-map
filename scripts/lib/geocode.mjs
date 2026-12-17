// Morada -> coordenadas via Nominatim (OpenStreetMap). Máx. 1 pedido/s, com cache em ficheiro.
import { readFile, writeFile } from "node:fs/promises";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org";
const REPO = process.env.GITHUB_REPOSITORY || "nunonovodesign-wq/underground-map";

export async function loadGeoCache(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return {};
  }
}
export const saveGeoCache = (file, c) => writeFile(file, JSON.stringify(c, null, 1) + "\n");

export async function geocode(query, country, cache) {
  const key = `${country}|${query}`.toLowerCase();
  if (key in cache) return cache[key];
  try {
    const url = `${BASE}/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}${country ? `&countrycodes=${country.toLowerCase()}` : ""}`;
    const res = await fetch(url, { headers: { "User-Agent": `underground-map/0.2 (https://github.com/${REPO})` } });
    await sleep(1100);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const [hit] = await res.json();
    cache[key] = hit ? { lat: Number(hit.lat), lon: Number(hit.lon) } : null;
  } catch (e) {
    console.warn("Geocodificação falhou:", query, String(e.message || e));
    return null; // não guarda falhas temporárias
  }
  return cache[key];
}
