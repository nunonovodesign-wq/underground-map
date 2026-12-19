// Géneros e tipos de espaço: os do código + os extra + os que o administrador acrescenta.
import { GENRES, KIND_LABEL } from "./classify.mjs";
import { has, tr } from "./i18n.js";

// Géneros extra (só se atribuem à mão; a varredura automática não os deteta).
export const EXTRA_GENRES = {
  techno: "Techno / House",
  dnb: "Drum & Bass",
  experimental: "Experimental / Noise",
  gotico: "Gótico / Dark",
  hiphop: "Hip-hop",
  hyperpop: "Hyperpop",
  ballroom: "Vogue / Ballroom",
};

// Tipos de espaço noturno (além de sala de concertos, clube, bar e pub).
export const EXTRA_KINDS = {
  club_nicho: "Clube de nicho / eletrónica",
  armazem: "Armazém / warehouse",
  dive_bar: "Bar alternativo / dive bar",
  associacao: "Associação cultural / coletivo DIY",
  popup: "Festa pop-up / rave",
  cave: "Cave / sala independente",
  queer: "Espaço queer / ballroom",
};

// Cor no mapa: cada tipo pertence a um dos 3 grupos de cor.
const GROUP = { music_venue: "music_venue", nightclub: "nightclub", bar: "bar", pub: "bar", club_nicho: "nightclub", armazem: "nightclub", popup: "nightclub", queer: "nightclub", dive_bar: "bar", associacao: "bar", cave: "music_venue" };
export const kindGroup = (k) => GROUP[k] || "bar";

const store = { genres: {}, kinds: {} };
export function setSite(s) {
  store.genres = (s && s.genres) || {};
  store.kinds = (s && s.kinds) || {};
}

// label: o que se mostra (o nome que o administrador pôs, senão a tradução da língua atual, senão o nome base).
// edit: o nome em português que o administrador edita.
const entry = (st, key, base, tier, prefix) => {
  const own = st[key] && st[key].label;
  return { key, label: own || (has(prefix + key) ? tr(prefix + key) : base), edit: own || base, hidden: !!(st[key] && st[key].hidden), tier, custom: false, base };
};
function build(st, baseList, extra, customTier, prefix) {
  const out = [];
  for (const [k, l] of Object.entries(baseList)) out.push(entry(st, k, l, "main", prefix));
  for (const [k, l] of Object.entries(extra)) out.push(entry(st, k, l, customTier === "main" ? "main" : "more", prefix));
  for (const [k, o] of Object.entries(st)) if (o && o.custom) out.push({ key: k, label: o.label || k, edit: o.label || k, hidden: !!o.hidden, tier: customTier, custom: true, base: o.label || k });
  return out;
}
const BASE_GENRES = Object.fromEntries(Object.entries(GENRES).map(([k, g]) => [k, g.label]));
const BASE_KINDS = { ...KIND_LABEL };

export const genres = () => build(store.genres, BASE_GENRES, EXTRA_GENRES, "more", "g.");
export const kinds = () => build(store.kinds, { ...BASE_KINDS, ...EXTRA_KINDS }, {}, "main", "k.");

const pretty = (k) => String(k).replace(/^x_/, "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
export const genreLabel = (k) => (genres().find((g) => g.key === k) || {}).label || pretty(k);
export const kindLabel = (k) => (kinds().find((g) => g.key === k) || {}).label || pretty(k);
export const hasGenre = (k) => genres().some((g) => g.key === k);
export const hasKind = (k) => kinds().some((g) => g.key === k);

const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const sameLabel = (a, b) => fold(a).trim() === fold(b).trim();

// Chave nova a partir de um nome: "x_" + nome simplificado. Nunca repete uma existente.
export function newKey(label, taken) {
  const slug = fold(label).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "novo";
  let key = "x_" + slug;
  for (let i = 2; taken.has(key); i++) key = `x_${slug}_${i}`;
  return key;
}
