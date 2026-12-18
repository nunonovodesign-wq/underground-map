// Lógica partilhada entre o navegador e o construtor de dados.
// Tem de ser puro (sem APIs de browser nem de Node) para correr nos dois lados.

export const GENRES = [
  { id: "rock", label: "Rock", re: /\b(rock|garage|psych|psychedelic|stoner|grunge|post\W?rock|alt\W?rock|kraut)\b/i },
  { id: "punk", label: "Punk", re: /\b(punk|post\W?punk|crust|anarcho|oi!|skate\W?punk|electro\W?punk)\b/i },
  { id: "hardcore", label: "Hardcore", re: /\b(hardcore|hc|metalcore|deathcore|grindcore|powerviolence|beatdown|emo|screamo)\b/i },
  { id: "metal", label: "Metal", re: /\b(metal|heavy\W?metal|black\W?metal|death\W?metal|doom|sludge|thrash|stoner\W?metal)\b/i },
  { id: "indie", label: "Indie / Alt", re: /\b(indie|alternativ[eo]|shoegaze|dream\W?pop|noise|experimental|avant\W?garde|lo\W?fi)\b/i },
  { id: "jazz", label: "Jazz / Blues", re: /\b(jazz|blues|free\W?jazz|improvis|bebop|swing|soul|funk|afrobeat)\b/i },
  { id: "electronic", label: "Eletrónica", re: /\b(techno|house|acid|electro|drum\W?&?\W?bass|dnb|jungle|breakbeat|dubstep|ambient|idm|ebm|industrial|darkwave|synth|trance|minimal|clubbing|dub|reggae|hip\W?hop|rap|disco|italo|dj\W?sets?)\b/i },
];

export const LIVE_RE = /\b(live\W?music|musica\W?ao\W?vivo|concertos?|concerts?|gigs?|live\W?acts?|palco|stage|dj\W?sets?|pista|clubbing|associacao\W?cultural|coletivo)\b/i;

export const fold = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

export function safeUrl(u) {
  const s = String(u || "").trim();
  if (!s) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s);
    return /^https?:$/.test(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

export function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function detectGenres(text) {
  const f = fold(text);
  const out = [];
  for (const g of GENRES) {
    if (g.re.test(f)) out.push(g.id);
  }
  return out;
}

export const hasLive = (text) => LIVE_RE.test(fold(text));

export function signalsFor({ name = "", kind = "", tagText = "", website = "" } = {}) {
  const full = `${name} ${tagText}`;
  const signals = [];
  if (kind === "music_venue") signals.push("sala_concertos");
  if (kind === "club") signals.push("clube");
  if (hasLive(full)) signals.push("ao_vivo");
  const genres = detectGenres(full);
  if (genres.length) signals.push("genero");
  if (website) signals.push("tem_site");
  return { signals, genres };
}

export function rate(v) {
  const sig = new Set(v.signals || []);
  let score = 0;
  if (sig.has("curadoria")) score += 5;
  if (sig.has("sala_concertos") || sig.has("clube")) score += 2;
  if (sig.has("ao_vivo") || sig.has("site_ao_vivo")) score += 2;
  if (sig.has("genero") || sig.has("site_genero")) score += 2;
  if (sig.has("site_eventos")) score += 2;
  if (sig.has("tem_site")) score += 1;
  if ((v.sources || []).length > 1) score += 1;

  v.score = score;
  if (v.verified || score >= 5) v.confidence = "high";
  else if (score >= 2) v.confidence = "medium";
  else v.confidence = "low";
  return v;
}

export function buildQuery(country = "PT") {
  return `[out:json][timeout:60];
area["ISO3166-1"="${country}"][admin_level=2]->.a;
(
  node["amenity"~"^(music_venue|nightclub|concert_hall|arts_centre)$"](area.a);
  way["amenity"~"^(music_venue|nightclub|concert_hall|arts_centre)$"](area.a);
  node["club"="music"](area.a);
  way["club"="music"](area.a);
  node["amenity"~"^(bar|pub)$"]["live_music"](area.a);
  way["amenity"~"^(bar|pub)$"]["live_music"](area.a);
  node["amenity"~"^(bar|pub)$"]["name"~"(rock|punk|metal|jazz|blues|techno|club|live|music|concert|disco|fado|indie)",i](area.a);
  way["amenity"~"^(bar|pub)$"]["name"~"(rock|punk|metal|jazz|blues|techno|club|live|music|concert|disco|fado|indie)",i](area.a);
);
out center tags;`;
}

export function normalize(el, country = "PT") {
  const tags = el.tags || {};
  const name = String(tags.name || tags["name:pt"] || tags["name:en"] || "").trim();
  if (!name) return null;
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (lat == null || lon == null) return null;

  let kind = "bar";
  if (tags.amenity === "music_venue" || tags.amenity === "concert_hall" || tags.amenity === "arts_centre") kind = "music_venue";
  else if (tags.amenity === "nightclub" || tags.club === "music") kind = "club";
  else if (tags.amenity === "pub") kind = "pub";

  const status = (tags.disused || tags.abandoned || tags["disused:amenity"] || tags["abandoned:amenity"]) ? "closed" : "active";
  const website = safeUrl(tags.website || tags["contact:website"] || tags.url || "");
  const instagram = safeUrl(tags["contact:instagram"] || tags.instagram || "");
  const facebook = safeUrl(tags["contact:facebook"] || tags.facebook || "");
  const city = String(tags["addr:city"] || tags["addr:town"] || tags["addr:municipality"] || "").trim();
  const address = [tags["addr:street"], tags["addr:housenumber"]].filter(Boolean).join(" ").trim();
  const tagText = Object.entries(tags).map(([k, v]) => `${k} ${v}`).join(" ");
  const { signals, genres } = signalsFor({ name, kind, tagText, website });

  const v = {
    id: `osm:${el.type}/${el.id}`,
    name,
    city,
    country,
    address,
    lat: Number(lat),
    lon: Number(lon),
    kind,
    status,
    website,
    instagram,
    facebook,
    genres,
    signals,
    sources: ["osm"],
    osmType: el.type,
    osmId: el.id
  };
  return rate(v);
}
