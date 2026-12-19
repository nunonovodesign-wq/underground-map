// Fonte 2: Overture Maps. Corre o script Python (DuckDB) e converte para o formato do site.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { signalsFor, rate, safeUrl, fold, isNoiseName } from "../../js/classify.mjs";

const run = promisify(execFile);

// `name` serve para não tratar karaokes como salas de concertos.
export function kindFromCategory(cat, name = "") {
  const c = fold(cat);
  if (/(music_venue|live_music|jazz_and_blues|rock_club|concert_hall|music_and_show)/.test(c) && !/karaok/.test(c + " " + fold(name))) return "music_venue";
  if (/(night_?club|dance_club|clubbing)/.test(c)) return "nightclub";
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
  if (isNoiseName(row.name)) return null; // restaurante, escola, teatro, hotel…
  const kind = kindFromCategory(row.primary_category ? `${row.primary_category},${row.category}` : row.category, row.name);
  const tagText = [row.category, ...(row.alternate_categories || [])].filter(Boolean).join(" ").replace(/_/g, " ");
  const { signals, genres } = signalsFor({ name: row.name, kind, tagText });
  const addr = row.address || {};

  const allUrls = [...(row.websites || []), ...(row.socials || [])];
  let website = "";
  for (const raw of allUrls) {
    const u = safeUrl(raw);
    if (!u) continue;
    const h = new URL(u).hostname.replace(/^www\./, "");
    if (!/(instagram\.com|facebook\.com|fb\.com|tiktok\.com)/.test(h)) {
      website = u;
      break;
    }
  }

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
    instagram: socialUrl(allUrls, "instagram.com"),
    facebook: socialUrl(allUrls, "facebook.com"),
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
      const venues = rows.map((r) => venueFromOverture(r, iso)).filter(Boolean);
      console.log(`Overture: ${iso} -> ${rows.length - venues.length} ignorados por serem restaurantes, escolas, teatros, hotéis…`);
      console.log(`Overture: ${iso} -> ${venues.length} lugares`);
      all.push(...venues);
    } catch (e) {
      console.warn(`Overture: falhou (${iso}), a continuar sem esta fonte:`, String(e.message || e).slice(0, 500));
    }
  }
  return all;
}
