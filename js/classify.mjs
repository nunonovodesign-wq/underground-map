// Lógica partilhada entre o browser (fallback ao vivo) e o script Node (scripts/fetch-osm.mjs).
// Sem dependências.
//
// Todas as comparações de texto são feitas sem acentos e em minúsculas ("Música" -> "musica"),
// por isso os padrões abaixo não levam acentos.

export const fold = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

// Constrói um regex que só aceita as palavras como palavras inteiras (não dentro de outras).
const words = (...parts) => new RegExp(`(?:^|[^a-z0-9])(?:${parts.join("|")})(?:$|[^a-z0-9])`);

// Exclusão de falsos positivos (escolas de música, karaokes, hotéis, lojas, estúdios de gravação, etc.).
const EXCLUDE_NAME_RE = words(
  "escolas?", "academias?", "conservatorios?", "institutos?",
  "music\\W?school", "school\\W?of\\W?music", "academy\\W?of\\W?music",
  "aulas?\\W?de", "formacao\\W?musical", "ensino\\W?artistico",
  "karaoke",
  "loja\\W?de\\W?musica", "instrumentos(?:\\W?musicais)?", "music\\W?store", "music\\W?shop", "lutier", "luthier",
  "estudios?\\W?de\\W?gravacao", "recording\\W?studio", "salas?\\W?de\\W?ensaio", "rehearsal\\W?studio",
  "hoteis", "hotel", "hostels?", "alojamento", "guest\\W?houses?", "guesthouses?", "resorts?", "pousadas?",
  "marisqueiras?", "churrasqueiras?", "churrascarias?", "pastelarias?", "padarias?"
);

const EXCLUDE_TAG_RE = words(
  "music_school", "school", "college", "university",
  "karaoke",
  "hotel", "motel", "hostel", "resort", "bed_and_breakfast", "vacation_rental",
  "musical_instrument", "music_store", "recording_studio"
);

export function isExcludedVenue(name, tagText = "") {
  if (EXCLUDE_NAME_RE.test(fold(name))) return true;
  if (tagText && EXCLUDE_TAG_RE.test(fold(tagText))) return true;
  return false;
}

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

const UNDERGROUND_RE = words("underground", "subterrane[oa]s?", "clandestin[oa]s?", "alternativ[oa]s?");

export const hasLive = (text) => LIVE_RE.test(fold(text));
export const hasUnderground = (text) => UNDERGROUND_RE.test(fold(text));

// Cada espaço guarda a lista de sinais que o levaram a aparecer. A pontuação sai daqui.
export const SIGNAL_LABEL = {
  sala_de_concertos: "Classificado como sala de concertos",
  ao_vivo: "Música ao vivo assinalada",
  genero_nome: "Género no nome",
  genero_etiquetas: "Género nas etiquetas ou descrição",
  underground: "Nome underground ou alternativo",
  clube: "Clube noturno",
  site_ao_vivo: "O site fala de música ao vivo",
  site_genero: "O site indica o género",
  site_eventos: "O site tem eventos agendados",
};

export function scoreSignals(sigs) {
  const has = (k) => sigs.includes(k);
  let s = 0;
  if (has("sala_de_concertos")) s += 3;
  if (has("ao_vivo") || has("site_ao_vivo") || has("site_eventos")) s += 2;
  if (has("genero_nome")) s += 2;
  else if (has("genero_etiquetas")) s += 3;
  else if (has("site_genero")) s += 2;
  if (has("underground")) s += 1;
  if (has("clube")) s += 1;
  return s;
}

// Confiança em estrelas (1 a 5). Verificado à mão = 5.
export function stars(v) {
  if (v.verified) return 5;
  const sc = v.score || 0;
  let n = sc >= 5 ? 5 : sc === 4 ? 4 : sc === 3 ? 3 : sc === 2 ? 2 : 1;
  const src = (v.sources || []).filter((x) => ["osm", "overture", "site"].includes(x)).length;
  if (sc >= 2 && src >= 2) n = Math.min(5, n + 1);
  return Math.max(n, { high: 3, medium: 2, low: 1 }[v.confidence] || 1);
}

export const confidenceOf = (score) => (score >= 3 ? "high" : score >= 2 ? "medium" : "low");

// Recalcula pontuação e confiança a partir dos sinais. Uma confiança definida à mão (curadoria) prevalece.
export function rate(v) {
  v.score = scoreSignals(v.signals || []);
  v.confidence = v.confidenceFixed || confidenceOf(v.score);
  return v;
}

// Sinais de um espaço a partir do nome, tipo, descrição e texto de etiquetas.
export function signalsFor({ name, kind, description = "", tagText = "", liveTag = false }) {
  const nameGenres = detectGenres(name);
  const tagGenres = detectGenres(tagText);
  const signals = [];
  if (kind === "music_venue") signals.push("sala_de_concertos");
  if (liveTag || hasLive(`${name} ${description}`)) signals.push("ao_vivo");
  if (nameGenres.length) signals.push("genero_nome");
  else if (tagGenres.length) signals.push("genero_etiquetas");
  if (hasUnderground(name)) signals.push("underground");
  if (kind === "nightclub") signals.push("clube");
  return { signals, genres: [...new Set([...nameGenres, ...tagGenres])] };
}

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
  const igBase = "https://www." + "instagram.com/";
  const fbBase = "https://www." + "facebook.com/";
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

    const tagText = Object.entries(tags)
      .filter(([k]) => /^(genre|music|live_music|description|amenity|club)/.test(k) && k !== "live_music")
      .map(([k, v]) => `${k} ${v}`)
      .join(" ");
    if (isExcludedVenue(tags.name, tagText)) continue;

    const closed = !tags.amenity || tags.opening_hours === "off";
    const description = [tags.description, tags["description:pt"], tags["description:en"]].filter(Boolean).join(" ");
    const { signals, genres } = signalsFor({ name: tags.name, kind: rawKind, description, tagText, liveTag: tags.live_music === "yes" });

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
      instagram: social(tags["contact:instagram"] || tags.instagram, igBase),
      facebook: social(tags["contact:facebook"] || tags.facebook, fbBase),
      hours: closed ? "" : tags.opening_hours || "",
      description: tags.description || tags["description:pt"] || "",
      genres,
      signals,
      sources: ["osm"],
    });
    rate(venues[venues.length - 1]);
  }
  for (const v of venues) {
    if (v._needsCity) v.city = nearestPlace(v.lat, v.lon, places);
    delete v._needsCity;
  }
  return venues;
}
