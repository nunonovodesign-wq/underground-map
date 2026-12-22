// Fonte 3: agendas de eventos (Viral Agenda). Dizem que espaços fazem concertos e festas com frequência,
// que é o sinal que o OpenStreetMap e o Overture quase nunca têm.
// Leve e educada: 3 leitores em paralelo, cada um com pausa de ~1,2 s entre pedidos, no máximo ~18 min por execução, e guarda tudo em cache (data/agenda-cache.json).
// Se o site mudar ou falhar, a varredura continua sem esta fonte.
import { readFile, writeFile } from "node:fs/promises";
import { detectGenres, fold, rate, isNoiseName, haversine } from "../../js/classify.mjs";
import { geocode } from "./geocode.mjs";

const BASE = "https://www.viralagenda.com";
const REPO = process.env.GITHUB_REPOSITORY || "nunonovodesign-wq/underground-map";
const UA = `underground-map/0.4 (+https://github.com/${REPO}; mapa cultural sem fins lucrativos)`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DELAY = Number(process.env.AGENDA_DELAY_MS ?? 1200);
const WORKERS = Number(process.env.AGENDA_WORKERS ?? 3);
const stats = { req: 0, fail: 0, ms: 0, codes: {} };
const CATS = ["concerts", "clubbing"];
const DISTRICTS = ["aveiro", "beja", "braga", "braganca", "castelo-branco", "coimbra", "evora", "faro", "guarda", "leiria", "lisboa", "portalegre", "porto", "santarem", "setubal", "viana-do-castelo", "vila-real", "viseu", "acores", "madeira"];
const NOT_CITY = new Set([...CATS, "literature", "tradition", "festivals", "theatre", "theater", "exhibitions", "cinema", "dance", "workshops", "sports", "kids", "gastronomy", "events", "p", "search", "education", "calls", "meetings", "performing-arts", "celebrations", "creative-experiences", "cinema-video", "markets-fairs", "tourism", "conferences", "comedy", "well-being", "music", "art", "nightlife", "fairs", "volunteering", "religion", "science", "technology", "fashion", "other"]);
const DAY = 24 * 3600 * 1000;

// Espaços institucionais ou que não são bares de música.
const ORG = /\b(europarque|pavilhao|estadio|coliseu|centro cultural|casa da cultura|camara municipal|junta de freguesia|paroquia|salao|multiusos|biblioteca|museu|castelo|parque|jardim|praca|largo|mercado|associacao (?:de )?(?:pais|reformados|desportiva)|bombeiros|santa casa|lar |centro social|fabrica da igreja|municipio|praia|vale|cais|quartel|casa da criatividade|camara|freguesia|escola|universidade|ginasio|pousada|hotel|quinta|herdade|fundacao|teatro|cineteatro|auditorio|cinema|fnac|ccb|igreja|capela|santuario|termas)\b/;

async function getText(url) {
  if (process.env.AGENDA_FIXTURE) {
    const fx = JSON.parse(await readFile(process.env.AGENDA_FIXTURE, "utf8"));
    return fx[url] ?? null;
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    stats.req++;
    const t1 = Date.now();
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" }, signal: ctrl.signal, redirect: "follow" });
    stats.ms += Date.now() - t1;
    await sleep(DELAY);
    if (!res.ok) { stats.fail++; stats.codes[res.status] = (stats.codes[res.status] || 0) + 1; return null; }
    return await res.text();
  } catch {
    stats.fail++;
    stats.codes.erro = (stats.codes.erro || 0) + 1;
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
  if (cache.list && Date.now() - cache.list.t < 30 * DAY && cache.list.items.length) return cache.list.items.filter((k) => !NOT_CITY.has(k.split("/")[1]));
  const items = new Set();
  for (const d of DISTRICTS) {
    const html = await getText(`${BASE}/pt/${d}`);
    if (!html) continue;
    const re = new RegExp(`href=["'](?:https?://(?:www\\.)?viralagenda\\.com)?/pt/${d}/([a-z0-9-]+)["'/]`, "gi");
    for (let m; (m = re.exec(html)); ) if (!NOT_CITY.has(m[1])) items.add(`${d}/${m[1]}`);
  }
  // Categorias (educação, comédia…) aparecem em vários distritos; cidades só em um.
  const count = {};
  for (const k of items) count[k.split("/")[1]] = (count[k.split("/")[1]] || 0) + 1;
  for (const k of [...items]) if (count[k.split("/")[1]] >= 3) items.delete(k);
  try {
    for (const x of JSON.parse(await readFile("data/agenda-cities.json", "utf8"))) items.add(x);
  } catch {}
  cache.list = { t: Date.now(), items: [...items] };
  return cache.list.items;
}

export async function fetchAgenda({ file = "data/agenda-cache.json", budgetMs = Number(process.env.AGENDA_BUDGET_MIN ?? 18) * 60000 } = {}) {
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
    // Cidades sem página (404) só são tentadas de novo ao fim de 30 dias.
    const due = list.filter((k) => { const c = cache.cities[k]; return !c || Date.now() - c.t > (c.ok ? 7 : 30) * DAY; }).sort((a, b) => (cache.cities[a]?.t || 0) - (cache.cities[b]?.t || 0));
    let next = 0;
    const worker = async () => {
      while (next < due.length && Date.now() - t0 <= budgetMs) {
        const key = due[next++];
        const venues = {};
        let ok = false;
        for (const cat of CATS) {
          const html = await getText(`${BASE}/pt/${key}/${cat}`);
          if (html == null) continue;
          ok = true;
          for (const e of parseAgenda(html)) {
            const v = (venues[e.venueSlug] ||= { name: e.venueName, n: 0, cats: {}, titles: [] });
            v.n++;
            v.cats[e.cat || cat] = (v.cats[e.cat || cat] || 0) + 1;
            if (v.titles.length < 12) v.titles.push(e.title);
          }
        }
        cache.cities[key] = { t: Date.now(), ok, venues };
        refreshed++;
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, WORKERS) }, worker));
    console.log(`Agenda: ${refreshed} cidades lidas nesta execução (${due.length - refreshed} por ler); ${stats.req} pedidos, ${stats.fail} falhados, ${stats.req ? Math.round(stats.ms / stats.req) : 0} ms em média; códigos de erro ${JSON.stringify(stats.codes)}`);
  } catch (e) {
    console.warn("Agenda: falhou, a continuar com o que está em cache:", String(e.message || e).slice(0, 300));
  }
  await writeFile(file, JSON.stringify(cache) + "\n");
  // Junta as cidades todas por espaço.
  const out = new Map();
  for (const [key, c] of Object.entries(cache.cities)) {
    for (const [slug, v] of Object.entries(c.venues || {})) {
      const city = key.split("/")[1].replace(/-/g, " ");
      const id = `${slug}|${fold(city)}`;
      const o = out.get(id) || { slug, name: v.name, city, key, n: 0, titles: [] };
      o.n += v.n;
      o.titles.push(...v.titles);
      out.set(id, o);
    }
  }
  return [...out.values()];
}

const norm = (n) => fold(n).replace(/\b(bar|cafe|pub|clube|club|o|a|os|as|de|do|da|the|e)\b/g, "").replace(/[^a-z0-9]/g, "");

const ck = (c) => fold(c).replace(/[^a-z0-9]/g, "");
const titleCase = (c) => c.replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Da|De|Do|Das|Dos|E)\b/g, (m) => m.toLowerCase());

// A página do espaço mostra a morada em texto simples ("Rua X - Cidade"), sem coordenadas.
export async function venueAddress(slug, cityText) {
  const html = await getText(`${BASE}/pt/p/${slug}`);
  if (!html) return "";
  const re = /<a\b[^>]*href=["'](?:https?:\/\/(?:www\.)?viralagenda\.com)?\/pt\/[a-z-]+\/[a-z0-9-]+["'][^>]*>/gi;
  for (let m; (m = re.exec(html)); ) {
    const before = strip(html.slice(Math.max(0, m.index - 400), m.index));
    const hit = before.match(/([^|•\n]{4,90}?)\s+-\s*$/);
    if (hit && /\d|rua|avenida|av\.|largo|praca|travessa|estrada|beco|cais|alameda|urbaniza|zona|lugar/i.test(fold(hit[1]))) return hit[1].trim();
  }
  return "";
}

// Junta os espaços da agenda aos que já temos (mesma cidade e nome parecido) ou cria os novos.
export async function applyAgenda(venues, agenda, geoCache, { minEvents = 2, maxGeocode = Number(process.env.AGENDA_MAX_GEOCODE ?? 80) } = {}) {
  const byCity = new Map();
  const display = new Map();
  for (const v of venues) {
    const k = ck(v.city);
    if (!byCity.has(k)) byCity.set(k, []);
    byCity.get(k).push(v);
    if (!display.has(k)) display.set(k, v.city);
  }
  const why = { poucos: 0, instituicao: 0, semLocal: 0, limite: 0 };
  let matched = 0, created = 0, approx = 0, geo = 0;
  for (const a of agenda) {
    if (a.n < minEvents) { why.poucos++; continue; }
    if (isNoiseName(a.name) || ORG.test(fold(a.name)) || ck(a.name) === ck(a.city)) { why.instituicao++; continue; }
    const cityName = display.get(ck(a.city)) || titleCase(a.city);
    const genres = detectGenres(a.titles.join(" "));
    const na = norm(a.name);
    const same = (byCity.get(ck(a.city)) || []).find((v) => {
      const nv = norm(v.name);
      return na && nv && (na === nv || (na.length >= 5 && nv.length >= 5 && (na.includes(nv) || nv.includes(na))));
    });
    const apply = (v) => {
      Object.defineProperty(v, "_titles", { value: a.titles.slice(0, 8), enumerable: false, configurable: true, writable: true });
      v.signals = [...new Set([...(v.signals || []), "agenda_concertos", ...(genres.length ? ["genero_etiquetas"] : [])])];
      v.genres = [...new Set([...(v.genres || []), ...genres])];
      v.sources = [...new Set([...(v.sources || []), "agenda"])];
      rate(v);
    };
    if (same) { apply(same); matched++; continue; }
    if (geo >= maxGeocode) { why.limite++; continue; }
    geo++;
    const nm = a.name.replace(/\s*\([^)]*\)\s*$/, "").trim() || a.name;
    // 1) rua + cidade (da página do espaço), 2) nome + cidade, 3) só a cidade, marcada como aproximada (só com 3+ eventos).
    const akey = `addr|${a.slug}`;
    if (!(akey in geoCache)) geoCache[akey] = await venueAddress(a.slug, a.city);
    const address = (geoCache[akey] || "").replace(a.name, "").replace(nm, "").replace(/^[\s,-]+/, "").trim();
    // O ponto tem de ficar perto da cidade: com 3+ espaços conhecidos na cidade, rejeita-se o que cair a mais de 25 km do centro
    // (o Nominatim por vezes devolve um homónimo noutro distrito, como um "Lusitano" em Beja para Santa Maria da Feira).
    const cv = byCity.get(ck(a.city)) || [];
    const med = (arr) => [...arr].sort((x, y) => x - y)[Math.floor(arr.length / 2)];
    const ref = cv.length >= 3 ? { lat: med(cv.map((x) => x.lat)), lon: med(cv.map((x) => x.lon)) } : null;
    const near = (g) => (g && ref && haversine(ref.lat, ref.lon, g.lat, g.lon) > 25 ? null : g);
    let g = address ? near(await geocode(`${address}, ${cityName}, Portugal`, "PT", geoCache)) : null;
    let approximate = false;
    if (!g) g = near(await geocode(`${nm}, ${cityName}, Portugal`, "PT", geoCache));
    if (!g && a.n >= 3) { g = near(await geocode(`${cityName}, Portugal`, "PT", geoCache)); approximate = !!g; }
    if (!g) { why.semLocal++; continue; }
    const v = { id: `a-${fold(a.slug).replace(/[^a-z0-9]/g, "").slice(0, 30)}-${ck(a.city).slice(0, 12)}`, osm: "", name: nm, kind: "bar", status: "active", lat: Math.round(g.lat * 1e6) / 1e6, lon: Math.round(g.lon * 1e6) / 1e6,
      country: "PT", city: cityName, address, website: "", instagram: "", facebook: "", hours: "", description: "", genres: [], signals: [], sources: [] };
    if (approximate) { v.approx = true; approx++; }
    apply(v);
    venues.push(v);
    created++;
  }
  console.log(`Agenda: ${matched} espaços já conhecidos confirmados, ${created} novos (${approx} com localização aproximada), ignorados: ${why.poucos} com poucos eventos, ${why.instituicao} instituições, ${why.semLocal} sem localização, ${why.limite} por limite desta execução`);
}
