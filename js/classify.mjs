// Classificação de espaços e géneros — partilhado entre a página e o script de recolha.
// Mantenha este ficheiro sem dependências externas para funcionar tanto no browser como em Node.

export const GENRES = [
  { id: "rock",       label: "Rock",         re: /\b(rock|garage|psych|psychedelic|stoner|grunge|surf|kraut|shoegaze|post-?rock|math-?rock)\b/ },
  { id: "punk",       label: "Punk",         re: /\b(punk|post-?punk|crust|d-?beat|ska|oi!?|anarcho|garage-?punk|electro-?punk)\b/ },
  { id: "hardcore",   label: "Hardcore",     re: /\b(hardcore|hc|metalcore|grind|grindcore|powerviolence|thrash|screamo)\b/ },
  { id: "metal",      label: "Metal",        re: /\b(metal|doom|sludge|black-?metal|death-?metal|heavy-?metal|stoner-?metal)\b/ },
  { id: "indie",      label: "Indie / Alt",  re: /\b(indie|alt|alternative|alternativ[ao]|new-?wave|dark-?wave|cold-?wave|synth-?pop|lo-?fi|dream-?pop|avant|experimental|noise)\b/ },
  { id: "jazz",       label: "Jazz / Blues", re: /\b(jazz|blues|bebop|improvis|free-?jazz|soul|funk|afrobeat)\b/ },
  { id: "electronic", label: "Eletrónica",   re: /\b(techno|house|electro|electronic|eletronic[ao]|rave|drum-?n-?bass|dnb|jungle|breakbeat|breaks|ambient|idm|trance|acid|minimal|dubstep|dub|reggae|hip-?hop|rap|disco|italo|clubbing|dj-?sets?)\b/ },
];

export const KIND_LABEL = {
  music_venue: "Sala de concertos",
  nightclub:   "Clube",
  bar:         "Bar",
  pub:         "Pub",
};

export const STATUS_LABEL = {
  active:   "Ativo",
  closed:   "Encerrado",
  inactive: "Sem atividade recente",
};

export const SOURCE_LABEL = {
  curadoria: "Curadoria",
  osm:       "OpenStreetMap",
  overture:  "Overture Maps",
  site:      "Site oficial",
  comunidade:"Comunidade",
};

export const CONFIDENCE_LABEL = {
  high:   "Confirmado",
  medium: "Provável",
  low:    "A confirmar",
};

// Normaliza texto para pesquisa / correspondência: minúsculas e sem acentos.
export function fold(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectGenres(text) {
  const f = fold(text);
  if (!f) return [];
  return GENRES.filter((g) => g.re.test(f)).map((g) => g.id);
}

const LIVE_RE = /\b(live|ao vivo|musica ao vivo|concert|concerto|concertos|gig|gigs|stage|palco|dj|djs|dj set|dj sets|club|clube|clubbing|pista|banda|bandas|jam|session|sessions|showcase|festival|sound-?system|associacao cultural|coletivo)\b/;
export const hasLive = (text) => LIVE_RE.test(fold(text));

const CLOSED_RE = /(disused|abandoned|razed|demolished|closed|permanently_closed|encerrado|fechado)/i;

// Extrai sinais objetivos a partir das etiquetas OSM / Overture e do nome.
export function signalsFor({ name = "", kind = "", tagText = "", status = "" }) {
  const signals = [];
  const full = `${name} ${tagText}`;
  if (kind === "music_venue") signals.push("etiqueta_sala");
  if (kind === "nightclub")   signals.push("etiqueta_clube");
  if (/live_music\s*=\s*(yes|true|1|dedicated|regular)/i.test(tagText)) signals.push("musica_ao_vivo");
  else if (hasLive(full)) signals.push("texto_ao_vivo");
  const genres = detectGenres(full);
  if (genres.length) signals.push("genero_identificado");
  const closed = CLOSED_RE.test(`${status} ${tagText}`);
  return { signals, genres, closed };
}

// Pontua e classifica a confiança do espaço a partir dos sinais reunidos.
// Não inventa dados: só resume a evidência disponível.
export function rate(venue) {
  let score = 0;
  const s = new Set(venue.signals || []);
  if (venue.verified || (venue.sources || []).includes("curadoria")) score += 5;
  if (s.has("etiqueta_sala"))       score += 3;
  if (s.has("etiqueta_clube"))      score += 2;
  if (s.has("musica_ao_vivo"))      score += 2;
  if (s.has("site_ao_vivo"))        score += 2;
  if (s.has("site_eventos"))        score += 2;
  if (s.has("site_genero"))         score += 1;
  if (s.has("genero_identificado")) score += 1;
  if (s.has("texto_ao_vivo"))       score += 1;
  if (venue.website || venue.instagram || venue.facebook) score += 1;
  if ((venue.sources || []).length >= 2) score += 1;
  if (venue.status === "closed") score -= 3;
  venue.score = score;
  venue.confidence = score >= 4 ? "high" : score >= 2 ? "medium" : "low";
  return venue;
}

// Filtra URLs para evitar esquemas perigosos (javascript:, data:, etc.).
export function safeUrl(raw) {
  if (!raw) return "";
  let s = String(raw).trim();
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.href;
  } catch {
    return "";
  }
}

// Query Overpass leve e rápida para não provocar timeout HTTP 502/504 no servidor público.
export function buildQuery(country = "PT") {
  const nameRe = "rock|punk|metal|jazz|blues|techno|club|live|music|concert|disco|fado|indie|underground|eletronic";
  return `[out:json][timeout:60];
area["ISO3166-1"="${country}"][admin_level=2]->.a;
(
  nwr["amenity"="music_venue"](area.a);
  nwr["amenity"="nightclub"](area.a);
  nwr["amenity"="arts_centre"](area.a);
  nwr["club"="music"](area.a);
  nwr["amenity"~"^(bar|pub)$"]["live_music"~"^(yes|true|1|dedicated|regular)$"](area.a);
  nwr["amenity"~"^(bar|pub)$"]["name"~"${nameRe}",i](area.a);
);
out center tags;`;
}
