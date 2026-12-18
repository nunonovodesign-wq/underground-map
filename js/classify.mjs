// Classificação de espaços e géneros musicais (PT/ES/FR/DE/GB).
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
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

const GENRES = [
  ["rock", /\b(rock|garage|psych|psychedelic|stoner|grunge|post\W?rock|alt\W?rock)\b/],
  ["punk", /\b(punk|post\W?punk|crust|d\W?beat|oi!|skate\W?punk|electro\W?punk)\b/],
  ["hardcore", /\b(hardcore|hxc|grindcore|powerviolence|emo|screamo)\b/],
  ["metal", /\b(metal|heavy\W?metal|black\W?metal|death\W?metal|doom|sludge|thrash)\b/],
  ["indie", /\b(indie|shoegaze|dream\W?pop|lo\W?fi|synth\W?pop|new\W?wave|darkwave)\b/],
  ["jazz", /\b(jazz|blues|free\W?jazz|improvisation|improvisada|fusion|soul|funk)\b/],
  ["electronic", /\b(techno|house|electronic|eletronica|electronica|dnb|drum\W?and\W?bass|jungle|dubstep|ambient|experimental|noise|industrial|ebm|acid|trance|breakbeat|ukg|dub|reggae|afrobeat|hip\W?hop|rap|disco|italo|clubbing)\b/],
];

const LIVE_RE = /\b(live\W?music|musica\W?ao\W?vivo|concertos?|concerts?|gigs?|shows?|dj\W?sets?|palco|stage|pista|associacao\W?cultural|coletivo)\b/;
const NAME_MUSIC_RE = /\b(rock|punk|metal|jazz|blues|techno|club|clube|live|music|musica|concert|disco|fado|indie|sound|groove|beat|sub|underground)\b/;

export function detectGenres(text) {
  const f = fold(text);
  const out = [];
  for (const [g, re] of GENRES) if (re.test(f)) out.push(g);
  return out;
}

export const hasLive = (text) => LIVE_RE.test(fold(text));

export function signalsFor({ name = "", kind = "bar", tagText = "", website = "" } = {}) {
  const signals = [];
  const full = `${name} ${tagText}`;
  if (kind === "music_venue") signals.push("sala_espetaculos");
  if (kind === "club") signals.push("clube");
  if (hasLive(full)) signals.push("ao_vivo");
  if (NAME_MUSIC_RE.test(fold(name))) signals.push("nome_musical");
  const genres = detectGenres(full);
  if (genres.length) signals.push("genero_detetado");
  if (website) signals.push("tem_site");
  return { signals, genres };
}

export function rate(v) {
  const s = new Set(v.signals || []);
  let score = 0;
  if (v.verified) score += 5;
  if (s.has("sala_espetaculos")) score += 2;
  if (s.has("clube")) score += 1.5;
  if (s.has("ao_vivo") || s.has("site_ao_vivo")) score += 1.5;
  if (s.has("genero_detetado") || s.has("site_genero")) score += 1.5;
  if (s.has("site_eventos")) score += 2;
  if (s.has("nome_musical")) score += 1;
  if (v.website || v.instagram || v.facebook) score += 0.5;
  if ((v.sources || []).length > 1) score += 1;
  v.score = Math.round(score * 10) / 10;
  v.confidence = score >= 3.5 ? "high" : score >= 1.5 ? "medium" : "low";
  return v;
}

export function buildQuery(country = "PT") {
  return `[out:json][timeout:60];
area["ISO3166-1"="${country}"][admin_level=2]->.a;
(
  nwr["amenity"="music_venue"](area.a);
  nwr["amenity"="nightclub"](area.a);
  nwr["amenity"="arts_centre"](area.a);
  nwr["club"="music"](area.a);
  nwr["amenity"~"^(bar|pub)$"]["live_music"](area.a);
  nwr["amenity"~"^(bar|pub)$"]["name"~"rock|punk|metal|jazz|blues|techno|club|clube|live|music|concert|disco|fado|indie",i](area.a);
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
