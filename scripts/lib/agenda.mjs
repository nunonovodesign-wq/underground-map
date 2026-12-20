// Fonte 3: agendas de eventos (Viral Agenda). Dizem que espaços fazem concertos e festas com frequência,
// que é o sinal que o OpenStreetMap e o Overture quase nunca têm.
// Leve e educada: 1 pedido a cada ~1,2 s, no máximo ~10 min por execução, e guarda tudo em cache (data/agenda-cache.json).
// Se o site mudar ou falhar, a varredura continua sem esta fonte.
import { readFile, writeFile } from "node:fs/promises";
import { detectGenres, fold, rate, isNoiseName } from "../../js/classify.mjs";
import { geocode } from "./geocode.mjs";

const BASE = "https://www.viralagenda.com";
const REPO = process.env.GITHUB_REPOSITORY || "nunonovodesign-wq/underground-map";
const UA = `underground-map/0.4 (+https://github.com/${REPO}; mapa cultural sem fins lucrativos)`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DELAY = Number(process.env.AGENDA_DELAY_MS ?? 1200);
const CATS = ["concerts", "clubbing"];
const DISTRICTS = ["aveiro", "beja", "braga", "braganca", "castelo-branco", "coimbra", "evora", "faro", "guarda", "leiria", "lisboa", "portalegre", "porto", "santarem", "setubal", "viana-do-castelo", "vila-real", "viseu", "acores", "madeira"];
const NOT_CITY = new Set([...CATS, "literature", "tradition", "festivals", "theatre", "theater", "exhibitions", "cinema", "dance", "workshops", "sports", "kids", "gastronomy", "events", "p", "search"]);
const DAY = 24 * 3600 * 1000;

// Espaços institucionais ou que não são bares de música.
const ORG = /\b(europarque|pavilhao|estadio|coliseu|centro cultural|casa da cultura|camara municipal|junta de freguesia|paroquia|salao|multiusos|biblioteca|museu|castelo|parque|jardim|praca|largo|mercado|associacao (?:de )?(?:pais|reformados|desportiva)|bombeiros|santa casa|lar |centro social|fabrica da igreja)\b/;

async function getText(url) {
  if (process.env.AGENDA_FIXTURE) {
    const fx = JSON.parse(await readFile(process.env.AGENDA_FIXTURE, "utf8"));
    return fx[url] ?? null;
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" }, signal: ctrl.signal, redirect: "follow" });
    await sleep(DELAY);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const strip = (s) => String(s || "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const abs = (h) => (h.startsWith("http") ? h.replace(/^https?:\/\/(www\.)?viralagenda\.com/, "") : h).split("#")[0].split("?")[0];

// Lê uma página de lista: cada evento tem um título (link /pt/events/...), o local (primeiro link /pt/p/... a seguir) e a categoria.
export function parseAgenda(html) {
  const anchors = [];
  const re = /<a\b[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (let m; (m = re.exec(html)); ) anchors.push({ href: abs(m[1]), text: strip(m[2]), at: m.index });
  const events = [];
  let cur = null;
  for (const a of anchors) {
    if (/^\/pt\/events\/\d+/.test(a.href)) {
      cur = { title: a.text, at: a.at, venueName: "", venueSlug: "", cat: "", city: "" };
      events.push(cur);
    } else if (cur && a.at - cur.at < 2500) {
      const seg = a.href.split("/").filter(Boolean);
      if (!cur.venueSlug && seg[1] === "p" && seg[2] && !/^\d+$/.test(seg[2]) && a.text) {
        cur.venueSlug = seg[2];
        cur.venueName = a.text;
      } else if (seg.length === 3 && seg[0] === "pt" && !cur.city && a.text) cur.city = a.text;
      else if (seg.length === 4 && CATS.includes(seg[3]) && !cur.cat) cur.cat = seg[3];
    }
  }
  return events.filter((e) => e.venueSlug);
}

// Descobre as páginas de cidades a partir das páginas dos distritos (e de data/agenda-cities.json, se existir).
async function discoverCities(cache) {
  const c = cache.cities || (cache.cities = {});
  if (cache.list && Date.now() - cache.list.t < 30 * DAY && cache.list.items.length) return cache.list.items;
  const items = new Set();
  for (const d of DISTRICTS) {
    const html = await getText(`${BASE}/pt/${d}`);
    if (!html) continue;
    const re = new RegExp(`href=["'](?:https?://(?:www\\.)?viralagenda\\.com)?/pt/${d}/([a-z0-9-]+)["'/]`, "gi");
    for (let m; (m = re.exec(html)); ) if (!NOT_CITY.has(m[1])) items.add(`${d}/${m[1]}`);
  }
  try {
    for (const x of JSON.parse(await readFile("data/agenda-cities.json", "utf8"))) items.add(x);
  } catch {}
  cache.list = { t: Date.now(), items: [...items] };
  return cache.list.items;
}

export async function fetchAgenda({ file = "data/agenda-cache.json", budgetMs = Number(process.env.AGENDA_BUDGET_MIN ?? 10) * 60000 } = {}) {
  let cache = {};
  try {
    cache = JSON.parse(await readFile(file, "utf8"));
  } catch {}
  cache.cities ||= {};
  const t0 = Date.now();
  let refreshed = 0;
  try {
    const list = await discoverCities(cache);
    console.log(`Agenda: ${list.length} cidades conhecidas`);
    // Atualiza primeiro as que nunca foram lidas, depois as mais antigas (cada cidade é relida no máximo de 7 em 7 dias).
    const due = list.filter((k) => !cache.cities[k] || Date.now() - cache.cities[k].t > 7 * DAY).sort((a, b) => (cache.cities[a]?.t || 0) - (cache.cities[b]?.t || 0));
    for (const key of due) {
      if (Date.now() - t0 > budgetMs) break;
      const venues = {};
      let ok = false;
      for (const cat of CATS) {
        const html = await getText(`${BASE}/pt/${key}/${cat}`);
        if (html == null) continue;
        ok = true;
        for (const e of parseAgenda(html)) {
          const v = (venues[e.venueSlug] ||= { name: e.venueName, city: e.city, n: 0, cats: {}, titles: [] });
          v.n++;
          v.cats[e.cat || cat] = (v.cats[e.cat || cat] || 0) + 1;
          if (v.titles.length < 12) v.titles.push(e.title);
        }
      }
      cache.cities[key] = { t: Date.now(), ok, venues };
      refreshed++;
    }
    console.log(`Agenda: ${refreshed} cidades lidas nesta execução (${due.length - refreshed} por ler)`);
  } catch (e) {
    console.warn("Agenda: falhou, a continuar com o que está em cache:", String(e.message || e).slice(0, 300));
  }
  await writeFile(file, JSON.stringify(cache) + "\n");
  // Junta as cidades todas por espaço.
  const out = new Map();
  for (const [key, c] of Object.entries(cache.cities)) {
    for (const [slug, v] of Object.entries(c.venues || {})) {
      const city = v.city || key.split("/")[1].replace(/-/g, " ");
      const id = `${slug}|${fold(city)}`;
      const o = out.get(id) || { slug, name: v.name, city, n: 0, titles: [] };
      o.n += v.n;
      o.titles.push(...v.titles);
      out.set(id, o);
    }
  }
  return [...out.values()];
}

const norm = (n) => fold(n).replace(/\b(bar|cafe|pub|clube|club|o|a|os|as|de|do|da|the|e)\b/g, "").replace(/[^a-z0-9]/g, "");

// Junta os espaços da agenda aos que já temos (mesma cidade e nome parecido) ou cria os novos.
export async function applyAgenda(venues, agenda, geoCache, { minEvents = 2, maxGeocode = Number(process.env.AGENDA_MAX_GEOCODE ?? 60) } = {}) {
  const byCity = new Map();
  for (const v of venues) {
    const k = fold(v.city);
    if (!byCity.has(k)) byCity.set(k, []);
    byCity.get(k).push(v);
  }
  let matched = 0, created = 0, skipped = 0, geo = 0;
  for (const a of agenda) {
    if (a.n < minEvents || isNoiseName(a.name) || ORG.test(fold(a.name))) { skipped++; continue; }
    const genres = detectGenres(a.titles.join(" "));
    const na = norm(a.name);
    const same = (byCity.get(fold(a.city)) || []).find((v) => {
      const nv = norm(v.name);
      return na && nv && (na === nv || (na.length >= 5 && nv.length >= 5 && (na.includes(nv) || nv.includes(na))));
    });
    const apply = (v) => {
      v.signals = [...new Set([...(v.signals || []), "agenda_concertos", ...(genres.length ? ["genero_etiquetas"] : [])])];
      v.genres = [...new Set([...(v.genres || []), ...genres])];
      v.sources = [...new Set([...(v.sources || []), "agenda"])];
      rate(v);
    };
    if (same) { apply(same); matched++; continue; }
    if (geo >= maxGeocode) { skipped++; continue; }
    geo++;
    const g = await geocode(`${a.name}, ${a.city}, Portugal`, "PT", geoCache);
    if (!g) { skipped++; continue; }
    const nm = a.name.replace(/\s*\([^)]*\)\s*$/, "").trim() || a.name;
    const v = { id: `a-${fold(a.slug).replace(/[^a-z0-9]/g, "").slice(0, 30)}-${fold(a.city).replace(/[^a-z0-9]/g, "").slice(0, 12)}`, osm: "", name: nm, kind: "bar", status: "active", lat: Math.round(g.lat * 1e6) / 1e6, lon: Math.round(g.lon * 1e6) / 1e6,
      country: "PT", city: a.city, address: "", website: "", instagram: "", facebook: "", hours: "", description: "", genres: [], signals: [], sources: [] };
    apply(v);
    venues.push(v);
    created++;
  }
  console.log(`Agenda: ${matched} espaços já conhecidos confirmados, ${created} novos, ${skipped} ignorados (poucos eventos, instituições ou sem localização)`);
}
