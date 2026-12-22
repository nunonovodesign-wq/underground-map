// Géneros e tipos de espaço que o administrador acrescentou (ou os extra do site) passam a fazer parte da varredura:
// o nome de cada um é procurado no nome, na descrição, nos eventos e no texto do site de cada espaço.
import { CONFIG } from "../../js/config.js";
import { EXTRA_GENRES, EXTRA_KINDS } from "../../js/taxonomy.js";
import { fold, rate } from "../../js/classify.mjs";

export async function fetchSiteSettings() {
  if (!CONFIG.supabaseUrl || !CONFIG.supabaseKey) return null;
  try {
    const res = await fetch(`${CONFIG.supabaseUrl}/rest/v1/settings?key=eq.site&select=value`, {
      headers: { apikey: CONFIG.supabaseKey, Authorization: `Bearer ${CONFIG.supabaseKey}` },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const [row] = await res.json();
    return row ? row.value : null;
  } catch (e) {
    console.warn("Taxonomia do administrador: sem acesso às definições do site:", String(e.message || e).slice(0, 160));
    return null;
  }
}

const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function termsRegex(label) {
  const terms = [...new Set(String(label || "").split(/[\/,;]/).map((x) => fold(x).trim()).filter((x) => x.length >= 3))];
  return terms.length ? new RegExp(`(^|[^a-z0-9])(${terms.map(esc).join("|")})([^a-z0-9]|$)`) : null;
}

function entries(stored = {}, extra = {}) {
  const out = [];
  for (const [key, label] of Object.entries(extra)) {
    const o = stored[key] || {};
    if (!o.deleted) out.push({ key, label: o.label || label });
  }
  for (const [key, o] of Object.entries(stored)) if (o && o.custom && !o.deleted) out.push({ key, label: o.label || key });
  return out.map((e) => ({ ...e, re: termsRegex(e.label) })).filter((e) => e.re);
}

export function applyCustomTaxonomy(venues, site, webCache, keyOf) {
  if (!site) return;
  const genres = entries(site.genres, EXTRA_GENRES);
  const kinds = entries(site.kinds, EXTRA_KINDS);
  if (!genres.length && !kinds.length) return;
  let g = 0, k = 0;
  const add = (arr, x) => { if (!arr.includes(x)) { arr.push(x); return true; } return false; };
  for (const v of venues) {
    const own = fold([v.name, v.description, ...(v._titles || [])].join(" "));
    const web = fold((v.website && webCache[keyOf(v.website)]?.text) || "");
    for (const e of genres) {
      const inOwn = e.re.test(own);
      if (!inOwn && !e.re.test(web)) continue;
      v.genres = v.genres || [];
      if (add(v.genres, e.key)) g++;
      add(v.signals, inOwn ? "genero_etiquetas" : "site_genero");
    }
    for (const e of kinds) {
      if (!e.re.test(own) && !e.re.test(web)) continue;
      v.kinds = v.kinds || [v.kind || "bar"];
      if (add(v.kinds, e.key)) k++;
    }
    rate(v);
  }
  console.log(`Géneros e tipos do administrador: ${genres.length} géneros e ${kinds.length} tipos procurados; ${g} atribuições de género e ${k} de tipo`);
}
