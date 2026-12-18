// Aspeto do site: 5 conjuntos de cores em degradê + cor sólida dos botões + textos por omissão.
export const PALETTES = [
  { id: "neon", name: "Neon", c: ["#ff2e7e", "#a78bfa", "#22d3ee"] },
  { id: "fogo", name: "Fogo", c: ["#ff4e50", "#fc913a", "#f9d423"] },
  { id: "oceano", name: "Oceano", c: ["#00c6ff", "#4f7cff", "#a855f7"] },
  { id: "toxico", name: "Tóxico", c: ["#b8ff3d", "#19e68c", "#00b3ff"] },
  { id: "rubi", name: "Rubi", c: ["#ff0844", "#d4145a", "#7c3aed"] },
];

export const DEFAULT_SITE = {
  brand1: "UNDERGROUND",
  brand2: "MAP",
  logo: "",
  logoOnly: false,
  palette: "neon",
  btn: "#ff2e7e",
  texts: {
    searchPlaceholder: "Pesquisar nome, cidade ou morada",
    near: "Perto de mim",
    genreTitle: "Género",
    kindTitle: "Tipo de espaço",
    suggest: "+ Sugerir espaço",
    footer: "",
  },
  genres: {}, // { rock: { label: "Rock", hidden: false } }
  kinds: {},
};

const HEX = /^#[0-9a-f]{6}$/i;

export function mergeSite(saved) {
  const s = saved && typeof saved === "object" ? saved : {};
  return {
    ...DEFAULT_SITE,
    ...s,
    texts: { ...DEFAULT_SITE.texts, ...(s.texts || {}) },
    genres: { ...(s.genres || {}) },
    kinds: { ...(s.kinds || {}) },
  };
}

export const paletteOf = (site) => PALETTES.find((p) => p.id === site.palette) || PALETTES[0];

export function applyTheme(site) {
  const p = paletteOf(site);
  const r = document.documentElement.style;
  r.setProperty("--pink", p.c[0]);
  r.setProperty("--violet", p.c[1]);
  r.setProperty("--cyan", p.c[2]);
  r.setProperty("--grad", `linear-gradient(135deg, ${p.c[0]} 0%, ${p.c[1]} 55%, ${p.c[2]} 100%)`);
  r.setProperty("--btn", HEX.test(site.btn) ? site.btn : "#ff2e7e");
  return p.c;
}

// Só aceita imagens PNG ou SVG em data URL (usadas apenas dentro de <img>, onde scripts não correm).
export const safeLogo = (v) => (/^data:image\/(png|svg\+xml);base64,[a-z0-9+/=]+$/i.test(v || "") && v.length < 400000 ? v : "");
