// Lógica partilhada entre o browser (fallback ao vivo) e o script Node (scripts/fetch-osm.mjs).
// Sem dependências.

export const GENRES = {
  rock: { label: "Rock", re: /\b(rock|rockabilly|grunge|garage|psychedelic|psych|stoner)\b/i },
  punk: { label: "Punk", re: /\b(punk|ska)\b/i },
  hardcore: { label: "Hardcore", re: /\b(hardcore|crust|d-?beat|grind(core)?)\b/i },
  metal: { label: "Metal", re: /\b(metal|thrash|doom|sludge)\b/i },
  indie: { label: "Indie / Alt", re: /\b(indie|alternativ[eao]?|shoegaze|post-?punk|new ?wave|noise|experimental)\b/i },
  jazz: { label: "Jazz / Blues", re: /\b(jazz|blues|soul|funk)\b/i },
  electronic: { label: "Eletrónica", re: /\b(techno|electro(nic|nica|nica)?|electrónica|house|drum ?n ?bass|dnb|rave)\b/i },
};

export const KIND_LABEL = {
  music_venue: "Sala de concertos",
  nightclub: "Clube",
  bar: "Bar",
  pub: "Pub",
};

const VENUE_AMENITIES = /^(music_venue|nightclub|bar|pub)$/;
const IGNORE_BRANDS = /hard rock (cafe|café)/gi;

export function buildQuery(iso) {
  return `[out:json][timeout:180];
area["ISO3166-1"="${iso}"][admin_level=2]->.a;
(
  nwr["amenity"="music_venue"](area.a);
  nwr["amenity"="nightclub"](area.a);
  nwr["amenity"~"^(bar|pub)$"]["live_music"="yes"](area.a);
  nwr["amenity"~"^(bar|pub)$"]["name"~"rock|punk|metal|hardcore|jazz|blues|underground|indie|garage|grunge|rockabilly|vinyl",i](area.a);
  nwr["disused:amenity"~"^(music_venue|nightclub)$"]["name"](area.a);
  nwr["was:amenity"~"^(music_venue|nightclub)$"]["name"](area.a);
  node["place"~"^(city|town)$"](area.a);
);
out center tags;`;
}

export function detectGenres(text) {
  const t = (text || "").replace(IGNORE_BRANDS, " ");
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

function score(tags, kind, genres, nameGenres) {
  let s = 0;
  if (kind === "music_venue") s += 3;
  if (tags.live_music === "yes") s += 2;
  if (nameGenres.length) s += 2;
  else if (genres.length) s += 3;
  if (/underground|alternativ/i.test(tags.name || "")) s += 1;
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

    const genreText = Object.entries(tags)
      .filter(([k]) => /^(genre|music|live_music|description)/.test(k) && k !== "live_music")
      .map(([k, v]) => `${k} ${v}`)
      .join(" ");
    const nameGenres = detectGenres(tags.name);
    const genres = [...new Set([...nameGenres, ...detectGenres(genreText)])];
    const s = score(tags, rawKind, detectGenres(genreText), nameGenres);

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
