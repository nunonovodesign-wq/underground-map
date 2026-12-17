// Lógica partilhada entre o browser (fallback ao vivo) e o script Node (scripts/fetch-osm.mjs).
// Sem dependências.
//
// Todas as comparações de texto são feitas sem acentos e em minúsculas ("Música" -> "musica"),
// por isso os padrões abaixo não levam acentos.

export const fold = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

// Constrói um regex que só aceita as palavras como palavras inteiras (não dentro de outras).
const words = (...parts) => new RegExp(`(?:^|[^a-z0-9])(?:${parts.join("|")})(?:$|[^a-z0-9])`);

export const GENRES = {
  rock: {
    label: "Rock",
    re: words(
      "rock(?:s|er|ers)?", "rockabilly", "rock\\W*(?:n|e|and)\\W*roll", "roques?\\W*n\\W*roll",
      "roqueir[oa]s?", "rockeir[oa]s?", "classic\\W?rock", "hard\\W?rock", "surf\\W?rock", "blues\\W?rock",
      "garage(?:\\W?rock)?", "grunge", "psicadelic[oa]s?", "psychedelic", "psych", "stoner", "britpop",
      // "roque" é também nome de pessoa: só conta com contexto de música.
      "(?:clube|bar|pub|musica|noites?|bandas?|concertos?|sala|palco)\\s+(?:de\\s+|do\\s+|da\\s+)?roques?"
    ),
  },
  punk: {
    label: "Punk",
    re: words("punk(?:s|e|es|er|ers)?", "ska", "skate\\W?punk", "anarco\\W?punk", "street\\W?punk"),
  },
  hardcore: {
    label: "Hardcore",
    re: words("hardcore", "hc", "crust(?:\\W?punk)?", "d\\W?beat", "grind(?:core)?", "power\\W?violence", "straight\\W?edge", "screamo", "metalcore"),
  },
  metal: {
    label: "Metal",
    re: words(
      "metal", "heavy\\W?metal", "thrash(?:\\W?metal)?", "trash\\W?metal", "doom(?:\\W?metal)?", "sludge",
      "black\\W?metal", "death\\W?metal", "power\\W?metal", "speed\\W?metal", "nu\\W?metal", "deathcore",
      "metaleir[oa]s?", "metalheads?", "headbang(?:er|ers)?"
    ),
  },
  indie: {
    label: "Indie / Alt",
    re: words(
      "indie", "independentes?", "alternativ[oa]s?", "alternative", "alt", "shoegaze", "pos\\W?punk", "post\\W?punk",
      "pos\\W?rock", "post\\W?rock", "new\\W?wave", "noise", "experimentais", "experimental", "lo\\W?fi",
      "dark\\W?wave", "gotic[oa]s?", "goth", "emo", "dream\\W?pop", "art\\W?rock", "synth\\W?wave"
    ),
  },
  jazz: {
    label: "Jazz / Blues",
    re: words("jazz(?:y)?", "blues", "soul", "funk", "swing", "jam\\W?sessions?"),
  },
  electronic: {
    label: "Eletrónica",
    re: words(
      "techno", "electro(?:nic[oa]s?)?", "eletro", "eletronic[oa]s?", "deep\\W?house", "tech\\W?house", "house\\W?music",
      "progressive\\W?house", "acid\\W?house", "drum\\W?(?:n|and|e)\\W?bass", "dnb", "rave", "trance", "psytrance",
      "dubstep", "breakbeat", "hardstyle", "ebm", "minimal\\W?techno", "synths?", "industrial\\W?music"
    ),
  },
};

// Sinais de música ao vivo no nome ou na descrição (quando não há live_music=yes).
const LIVE_RE = words(
  "ao\\W?vivo", "live", "live\\W?music", "live\\W?club", "concertos?", "bandas?", "palcos?", "gigs?",
  "sala\\W?de\\W?(?:concertos?|espectaculos?|espetaculos?|musica)", "jam\\W?sessions?", "open\\W?mic",
  "microfone\\W?aberto", "tributo", "tribute", "banda\\W?ao\\W?vivo"
);

const UNDERGROUND_RE = words("underground", "subterraneo", "clandestin[oa]s?", "alternativ[oa]s?");

export const KIND_LABEL = {
  music_venue: "Sala de concertos",
  nightclub: "Clube",
  bar: "Bar",
  pub: "Pub",
};

const VENUE_AMENITIES = /^(music_venue|nightclub|bar|pub)$/;
const IGNORE_BRANDS = /hard rock (cafe|hotel)/g;

export function buildQuery(iso) {
  return `[out:json][timeout:180];
area["ISO3166-1"="${iso}"][admin_level=2]->.a;
(
  nwr["amenity"="music_venue"](area.a);
  nwr["amenity"="nightclub"](area.a);
  nwr["amenity"~"^(bar|pub)$"]["live_music"="yes"](area.a);
  nwr["amenity"~"^(bar|pub)$"]["name"~"rock|roque|punk|metal|hardcore|jazz|blues|underground|indie|garage|grunge|rockabilly|vinyl|vinil|ao vivo|concerto|alternativ|psicad|noise|techno|funk|soul|ska |live",i](area.a);
  nwr["disused:amenity"~"^(music_venue|nightclub)$"]["name"](area.a);
  nwr["was:amenity"~"^(music_venue|nightclub)$"]["name"](area.a);
  node["place"~"^(city|town)$"](area.a);
);
out center tags;`;
}

export function detectGenres(text) {
  const t = fold(text).replace(IGNORE_BRANDS, " ");
  return Object.keys(GENRES).filter((g) => GENRES[g].re.test(t));
}

export function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Aceita apenas http(s). Devolve "" se não for um URL válido.
export function safeUrl(value) {
  if (!value) return "";
  let v = String(value).trim().split(";")[0].trim();
  if (!v) return "";
  if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) v = "https://" + v;
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : "";
  } catch {
    return "";
  }
}

function social(value, base) {
  if (!value) return "";
  const v = String(value).trim().split(";")[0].trim();
  if (!v) return "";
  if (/^https?:\/\//i.test(v) || /\./.test(v)) return safeUrl(v);
  return base + encodeURIComponent(v.replace(/^@/, ""));
}

function score(tags, kind, tagGenres, nameGenres, isLive) {
  let s = 0;
  if (kind === "music_venue") s += 3;
  if (isLive) s += 2;
  if (nameGenres.length) s += 2;
  else if (tagGenres.length) s += 3;
  if (UNDERGROUND_RE.test(fold(tags.name))) s += 1;
  if (kind === "nightclub") s += 1;
  return s;
}

function nearestPlace(lat, lon, places) {
  let best = null;
  let bestD = 20; // km
  for (const p of places) {
    const d = haversine(lat, lon, p.lat, p.lon);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best ? best.name : "";
}

export function normalize(elements, iso) {
  const places = [];
  const venues = [];
  for (const el of elements) {
    const tags = el.tags || {};
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null) continue;
    if (tags.place && !tags.amenity) {
      if (tags.name) places.push({ name: tags.name, lat, lon });
      continue;
    }
    if (!tags.name) continue;
    const rawKind = tags.amenity || tags["disused:amenity"] || tags["was:amenity"];
    if (!VENUE_AMENITIES.test(rawKind || "")) continue;
    const closed = !tags.amenity || tags.opening_hours === "off";

    const description = [tags.description, tags["description:pt"], tags["description:en"]].filter(Boolean).join(" ");
    const genreText = Object.entries(tags)
      .filter(([k]) => /^(genre|music|live_music|description)/.test(k) && k !== "live_music")
      .map(([k, v]) => `${k} ${v}`)
      .join(" ");
    const nameGenres = detectGenres(tags.name);
    const tagGenres = detectGenres(genreText);
    const genres = [...new Set([...nameGenres, ...tagGenres])];
    const isLive = tags.live_music === "yes" || LIVE_RE.test(fold(`${tags.name} ${description}`));
    const s = score(tags, rawKind, tagGenres, nameGenres, isLive);

    const street = [tags["addr:street"], tags["addr:housenumber"]].filter(Boolean).join(" ");
    const city = tags["addr:city"] || tags["addr:town"] || tags["addr:village"] || "";
    const type = el.type || "node";
    venues.push({
      id: `${type[0]}${el.id}`,
      osm: `${type}/${el.id}`,
      name: tags.name,
      kind: rawKind,
      status: closed ? "closed" : "active",
      lat: Math.round(lat * 1e6) / 1e6,
      lon: Math.round(lon * 1e6) / 1e6,
      country: iso,
      city,
      _needsCity: !city,
      address: [street, tags["addr:postcode"], city].filter(Boolean).join(", "),
      website: safeUrl(tags.website || tags["contact:website"] || tags.url),
      instagram: social(tags["contact:instagram"] || tags.instagram, "https://www.instagram.com/"),
      facebook: social(tags["contact:facebook"] || tags.facebook, "https://www.facebook.com/"),
      hours: closed ? "" : tags.opening_hours || "",
      description: tags.description || tags["description:pt"] || "",
      genres,
      score: s,
      confidence: s >= 3 ? "high" : s >= 2 ? "medium" : "low",
    });
  }
  for (const v of venues) {
    if (v._needsCity) v.city = nearestPlace(v.lat, v.lon, places);
    delete v._needsCity;
  }
  return venues;
}
