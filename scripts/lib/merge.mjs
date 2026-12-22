// Junta fontes e remove duplicados. Prioridade: curadoria > OSM > Overture.
import { haversine, fold, rate } from "../../js/classify.mjs";

const PRIORITY = { curadoria: 0, comunidade: 1, osm: 2, overture: 3, fsq: 4 };
const rank = (v) => Math.min(...v.sources.map((s) => PRIORITY[s] ?? 9));
const norm = (n) => fold(n).replace(/\b(bar|cafe|pub|clube|club|o|a|os|as|de|do|da|the)\b/g, "").replace(/[^a-z0-9]/g, "");
const host = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

export function isSame(a, b) {
  const d = haversine(a.lat, a.lon, b.lat, b.lon);
  const na = norm(a.name), nb = norm(b.name);
  if (na && na === nb && d < 0.4) return true;
  if (na.length >= 5 && nb.length >= 5 && (na.includes(nb) || nb.includes(na)) && d < 0.1) return true;
  const ha = host(a.website), hb = host(b.website);
  return !!(ha && ha === hb && d < 0.5);
}

function absorb(main, other) {
  for (const k of ["website", "instagram", "facebook", "address", "city", "hours", "description", "osm"]) if (!main[k] && other[k]) main[k] = other[k];
  main.genres = [...new Set([...(main.genres || []), ...(other.genres || [])])];
  main.signals = [...new Set([...(main.signals || []), ...(other.signals || [])])];
  main.sources = [...new Set([...main.sources, ...other.sources])];
  if (other.verified) main.verified = true;
  if (!main.note && other.note) main.note = other.note;
  if (main.kind === "bar" && other.kind !== "bar" && !main._curated) main.kind = other.kind;
  if (other.sugestao && !main.sugestao) main.sugestao = other.sugestao;
}

export function mergeVenues(lists) {
  const all = lists.flat().sort((a, b) => rank(a) - rank(b));
  const kept = [];
  const grid = new Map(); // células de ~0,02º para não comparar tudo com tudo
  const cell = (v) => `${Math.floor(v.lat / 0.02)}:${Math.floor(v.lon / 0.02)}`;
  for (const v of all) {
    const cx = Math.floor(v.lat / 0.02), cy = Math.floor(v.lon / 0.02);
    let match = null;
    outer: for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const k of grid.get(`${cx + i}:${cy + j}`) || []) if (isSame(k, v)) { match = k; break outer; }
    if (match) {
      absorb(match, v);
      continue;
    }
    kept.push(v);
    const key = cell(v);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(v);
  }
  kept.forEach(rate);
  return kept;
}
