// Fonte 2: Overture Maps. Corre o script Python (DuckDB) e converte para o formato do site.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { signalsFor, rate, safeUrl, fold } from "../../js/classify.mjs";

const run = promisify(execFile);

export function kindFromCategory(cat) {
  const c = fold(cat);
  if (/(music_venue|live_music|jazz_and_blues|rock_club|concert_hall|music_and_show)/.test(c)) return "music_venue";
  if (/(night_?club|dance_club)/.test(c)) return "nightclub";
  if (/(^|_)pub(_|$)|irish_pub/.test(c)) return "pub";
  return "bar";
}

function socialUrl(list, host) {
  for (const u of list || []) {
    const url = safeUrl(u);
    if (!url) continue;
    const h = new URL(url).hostname.replace(/^www\./, "");
    if (h === host || h.endsWith("." + host)) return url;
  }
  return "";
}

// `row` é uma linha devolvida pelo script Python.
export function venueFromOverture(row, iso) {
  const kind = kindFromCategory(row.category);
  const { signals, genres } = signalsFor({ name: row.name, kind });
  const addr = row.address || {};
  const website = safeUrl((row.websites || [])[0]);
  const v = {
    id: `o${String(row.id).replace(/[^a-z0-9]/gi, "").slice(0, 14)}`,
    osm: "",
    name: row.name,
    kind,
    status: /closed/i.test(row.operating_status || "") ? "closed" : "active",
    lat: Math.round(row.lat * 1e6) / 1e6,
    lon: Math.round(row.lon * 1e6) / 1e6,
    country: iso,
    city: addr.locality || "",
    address: [addr.freeform, addr.postcode, addr.locality].filter(Boolean).join(", "),
    website,
    instagram: socialUrl(row.socials, "instagram.com"),
    facebook: socialUrl(row.socials, "facebook.com"),
    hours: "",
    description: "",
    genres,
    signals,
    sources: ["overture"],
    _overtureConfidence: Number(row.confidence) || 0,
  };
  return rate(v);
}

export async function fetchOverture(countries) {
  const all = [];
  for (const iso of countries) {
    try {
      const { stdout } = await run("python3", ["scripts/fetch_overture.py", iso], { maxBuffer: 1 << 29 });
      const rows = JSON.parse(stdout || "[]");
      const venues = rows.map((r) => venueFromOverture(r, iso));
      console.log(`Overture: ${iso} -> ${venues.length} lugares`);
      all.push(...venues);
    } catch (e) {
      console.warn(`Overture: falhou (${iso}), a continuar sem esta fonte:`, String(e.message || e).slice(0, 500));
    }
  }
  return all;
}
