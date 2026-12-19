// Idioma da interface: escolha guardada > língua do browser > inglês.
import { LANGS, STRINGS } from "./strings.js";

export { LANGS };
const KEY = "um-lang";
const CODES = LANGS.map((l) => l.code);
let current = "pt";
const listeners = [];

export function detect(nav = typeof navigator !== "undefined" ? navigator : {}, store = null) {
  try {
    const saved = (store || (typeof localStorage !== "undefined" ? localStorage : null))?.getItem(KEY);
    if (saved && CODES.includes(saved)) return saved;
  } catch { /* sem armazenamento */ }
  for (const l of nav.languages && nav.languages.length ? nav.languages : [nav.language || ""]) {
    const code = String(l).toLowerCase().split("-")[0];
    if (CODES.includes(code)) return code;
  }
  return "en";
}

export const lang = () => current;
export const locale = () => (LANGS.find((l) => l.code === current) || LANGS[0]).locale;

export function setLang(code, { save = true } = {}) {
  if (!CODES.includes(code)) return;
  current = code;
  if (typeof document !== "undefined") document.documentElement.lang = code;
  if (save) { try { localStorage.setItem(KEY, code); } catch { /* ignorar */ } }
  listeners.forEach((f) => f(code));
}
export const onLang = (f) => listeners.push(f);
export const initLang = () => setLang(detect(), { save: false });

// tr("u.confTitle", { n: 3 }). Procura na língua atual, depois em português, depois devolve `fallback` ou a chave.
export function tr(key, vars, fallback) {
  let s = (STRINGS[current] && STRINGS[current][key]) ?? STRINGS.pt[key] ?? fallback ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
// Só devolve se existir tradução própria na língua atual (senão undefined).
export const has = (key) => !!(STRINGS[current] && STRINGS[current][key] != null);
