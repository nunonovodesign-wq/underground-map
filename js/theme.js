import { DEFAULT_STARS } from "./classify.mjs";
import { lang, has, tr } from "./i18n.js";

// Aspeto do site: 5 conjuntos de cores em degradê + cor sólida dos botões + textos por omissão.
export const PALETTES = [
  { id: "neon", name: "Neon", c: ["#ff2e7e", "#a78bfa", "#22d3ee"] },
  { id: "fogo", name: "Fogo", c: ["#ff4e50", "#fc913a", "#f9d423"] },
  { id: "oceano", name: "Oceano", c: ["#00c6ff", "#4f7cff", "#a855f7"] },
  { id: "toxico", name: "Tóxico", c: ["#b8ff3d", "#19e68c", "#00b3ff"] },
  { id: "rubi", name: "Rubi", c: ["#ff0844", "#d4145a", "#7c3aed"] },
];

// Textos editáveis no painel de administração: [chave, nome, valor por omissão, grupo, longo?]
export const TEXT_FIELDS = [
  ["searchPlaceholder", "Texto da pesquisa", "Pesquisar nome do local", "Barra e filtros"],
  ["near", "Botão “perto de mim”", "Perto de mim", "Barra e filtros"],
  ["filters", "Botão dos filtros (telemóvel)", "Filtros", "Barra e filtros"],
  ["login", "Botão de entrar", "Entrar", "Barra e filtros"],
  ["genreTitle", "Título dos géneros", "Género", "Barra e filtros"],
  ["moreGenres", "Botão para abrir mais géneros", "Mais géneros", "Barra e filtros"],
  ["lessGenres", "Botão para fechar os géneros extra", "Menos géneros", "Barra e filtros"],
  ["kindTitle", "Título dos tipos", "Tipo de espaço", "Barra e filtros"],
  ["distTitle", "Título da distância", "Distância", "Barra e filtros"],
  ["distAny", "Distância sem limite", "Qualquer", "Barra e filtros"],
  ["cityTitle", "Título da cidade", "Cidade", "Barra e filtros"],
  ["cityAll", "Cidade: todas", "Todas", "Barra e filtros"],
  ["lowLabel", "Caixa dos bares e clubes generalistas", "Incluir bares e clubes mainstream", "Barra e filtros"],
  ["lowNote", "Nota ao lado dessa caixa", "(secção secundária)", "Barra e filtros"],
  ["suggest", "Botão de sugerir (rodapé)", "+ Sugerir espaço", "Barra e filtros"],
  ["footer", "Texto no fundo do painel", "", "Barra e filtros", true],
  ["loading", "Mensagem ao carregar", "A carregar espaços…", "Lista"],
  ["countOne", "Contagem (um espaço)", "espaço encontrado", "Lista"],
  ["countMany", "Contagem (vários espaços)", "espaços encontrados", "Lista"],
  ["noResults", "Sem resultados", "Nenhum espaço com estes filtros.", "Lista"],
  ["fOpen", "Etiqueta “aberto”", "Aberto", "Ficha do espaço"],
  ["fClosed", "Etiqueta “fechado”", "Fechado", "Ficha do espaço"],
  ["fRating", "Legenda das estrelas", "Confiança", "Ficha do espaço"],
  ["fCity", "Campo cidade", "Cidade", "Ficha do espaço"],
  ["fAddress", "Campo morada", "Morada", "Ficha do espaço"],
  ["fHours", "Campo horário", "Horário", "Ficha do espaço"],
  ["fDesc", "Campo descrição", "Descrição", "Ficha do espaço"],
  ["fWebsite", "Botão do site", "Site oficial", "Ficha do espaço"],
  ["fDirections", "Botão de chegar lá (GPS)", "Como chegar", "Ficha do espaço"],
  ["fSuggestChange", "Botão de sugerir alteração", "Sugerir alteração", "Ficha do espaço"],
  ["fWhy", "Título “porque aparece”", "Porque aparece", "Ficha do espaço"],
  ["sNoteLabel", "Título da nota para o administrador", "Nota para o administrador", "Sugestões"],
  ["sNotePlaceholder", "Texto de ajuda dessa nota", "Opcional: justifica a fiabilidade da informação (ex.: site oficial, Instagram, agenda de concertos, ano de abertura).", "Sugestões", true],
];
export const DEFAULT_TEXTS = Object.fromEntries(TEXT_FIELDS.map(([k, , d]) => [k, d]));
// Texto da interface. Em português vale o que o administrador editou; nas outras línguas, a tradução própria (o rodapé é sempre o do administrador).
export const tx = (site, key) => {
  if (key !== "footer" && lang() !== "pt" && has("t." + key)) return tr("t." + key);
  return (site && site.texts && site.texts[key]) || DEFAULT_TEXTS[key] || "";
};

export const DEFAULT_SITE = {
  brand1: "UNDERGROUND",
  brand2: "MAP",
  logo: "",
  logoOnly: false,
  palette: "neon",
  btn: "#ff2e7e",
  texts: { ...DEFAULT_TEXTS },
  genres: {}, // { rock: { label: "Rock", hidden: false }, x_funk: { label: "Funk", custom: true } }
  kinds: {},
  genreOrder: [], // chaves pela ordem escolhida
  kindOrder: [],
  stars: structuredClone(DEFAULT_STARS),
};

const HEX = /^#[0-9a-f]{6}$/i;

// Textos que já foram o padrão e ficaram gravados no site: voltam ao padrão novo (se o administrador os escreveu de propósito, é só editar outra vez).
const OLD_TEXTS = {
  searchPlaceholder: ["Pesquisar nome, cidade ou morada"],
  lowLabel: ["Incluir bares e clubes generalistas"],
  lowNote: ["(confiança baixa)"],
};

export function mergeSite(saved) {
  const s = saved && typeof saved === "object" ? saved : {};
  if (s.texts) {
    s.texts = { ...s.texts };
    for (const [k, olds] of Object.entries(OLD_TEXTS)) if (olds.includes(s.texts[k])) delete s.texts[k];
  }
  const st = s.stars && typeof s.stars === "object" ? s.stars : {};
  return {
    ...DEFAULT_SITE,
    ...s,
    texts: { ...DEFAULT_TEXTS, ...(s.texts || {}) },
    genres: { ...(s.genres || {}) },
    kinds: { ...(s.kinds || {}) },
    genreOrder: Array.isArray(s.genreOrder) ? s.genreOrder.map(String) : [],
    kindOrder: Array.isArray(s.kindOrder) ? s.kindOrder.map(String) : [],
    stars: {
      ...DEFAULT_STARS,
      ...st,
      w: { ...DEFAULT_STARS.w, ...(st.w || {}) },
      t: Array.isArray(st.t) && st.t.length === 4 ? st.t.map(Number) : [...DEFAULT_STARS.t],
      floor: { ...DEFAULT_STARS.floor, ...(st.floor || {}) },
    },
  };
}

export const paletteOf = (site) => PALETTES.find((p) => p.id === site.palette) || PALETTES[0];

export function themeVars(site) {
  const p = paletteOf(site);
  return {
    "--pink": p.c[0], "--violet": p.c[1], "--cyan": p.c[2],
    "--grad": `linear-gradient(135deg, ${p.c[0]} 0%, ${p.c[1]} 55%, ${p.c[2]} 100%)`,
    "--btn": HEX.test(site.btn) ? site.btn : "#ff2e7e",
  };
}

export function applyTheme(site) {
  const r = document.documentElement.style;
  const v = themeVars(site);
  for (const k of Object.keys(v)) r.setProperty(k, v[k]);
  return paletteOf(site).c;
}

// Só aceita imagens PNG ou SVG em data URL (usadas apenas dentro de <img>, onde scripts não correm).
export const safeLogo = (v) => (/^data:image\/(png|svg\+xml);base64,[a-z0-9+/=]+$/i.test(v || "") && v.length < 400000 ? v : "");
