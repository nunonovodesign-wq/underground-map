// Fonte 3: sites dos próprios espaços.
// Lê só páginas públicas, respeita o robots.txt, espera entre pedidos e NÃO guarda o texto das
// páginas: guarda apenas sinais derivados (género, música ao vivo, eventos) e ligações a redes sociais.
import { readFile, writeFile } from "node:fs/promises";
import { fold, hasLive, detectGenres, rate, safeUrl } from "../../js/classify.mjs";

const REPO = process.env.GITHUB_REPOSITORY || "nunonovodesign-wq/underground-map";
const UA = `UndergroundMapBot/0.2 (+https://github.com/${REPO})`;
const BOT_TOKEN = "undergroundmapbot";
const TIMEOUT_MS = 10000;
const MAX_BYTES = 1_500_000;
const CACHE_DAYS_OK = 45;
const CACHE_DAYS_FAIL = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- robots.txt ---------- */

export function parseRobots(text) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    const val = line.slice(i + 1).trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if (key === "allow" || key === "disallow") {
      if (cur) cur.rules.push({ allow: key === "allow", path: val });
      lastWasAgent = false;
    } else lastWasAgent = false;
  }
  return groups;
}

export function robotsAllows(groups, path) {
  const mine = groups.find((g) => g.agents.some((a) => a !== "*" && BOT_TOKEN.includes(a)));
  const group = mine || groups.find((g) => g.agents.includes("*"));
  if (!group) return true;
  let best = null;
  for (const r of group.rules) {
    if (!r.path) continue; // "Disallow:" vazio = tudo permitido
    const pattern = r.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$");
    if (new RegExp("^" + pattern).test(path) && (!best || r.path.length >= best.path.length)) best = r;
  }
  return best ? best.allow : true;
}

const robotsCache = new Map();
async function allowedByRobots(url) {
  const u = new URL(url);
  if (!robotsCache.has(u.origin)) {
    robotsCache.set(
      u.origin,
      (async () => {
        try {
          const res = await timedFetch(`${u.origin}/robots.txt`);
          if (res.status === 401 || res.status === 403) return "deny";
          if (res.status >= 500) return "skip";
          if (!res.ok) return [];
          return parseRobots((await res.text()).slice(0, 200_000));
        } catch {
          return "skip";
        }
      })()
    );
  }
  const g = await robotsCache.get(u.origin);
  if (g === "deny" || g === "skip") return false;
  return robotsAllows(g, u.pathname + u.search);
}

/* ---------- pedidos ---------- */

async function timedFetch(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" }, signal: ctrl.signal, redirect: "follow" });
  } finally {
    clearTimeout(t);
  }
}

const lastHit = new Map();
async function politeGet(url) {
  const host = new URL(url).host;
  const wait = (lastHit.get(host) || 0) + 1000 - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
  if (!(await allowedByRobots(url))) return null;
  const res = await timedFetch(url);
  lastHit.set(host, Date.now());
  const type = res.headers.get("content-type") || "";
  if (!res.ok || !/html|xml/i.test(type)) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  return { html: buf.subarray(0, MAX_BYTES).toString("utf8"), url: res.url || url };
}

/* ---------- extração ---------- */

const strip = (s) => String(s || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const attr = (tag, name) => (tag.match(new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i")) || [])[2] ?? (tag.match(new RegExp(`${name}\\s*=\\s*'([^']*)'`, "i")) || [])[1] ?? "";

export function extractPage(html, baseUrl) {
  const title = strip((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]);
  const description = metas
    .filter((m) => /name=["']description["']|property=["']og:description["']/i.test(m))
    .map((m) => attr(m, "content"))
    .join(" ");
  const headings = [...html.matchAll(/<h[123][^>]*>([\s\S]*?)<\/h[123]>/gi)].slice(0, 20).map((m) => strip(m[1])).join(" ");

  // Extrai texto visível do corpo (parágrafos, listas e blocos principais) sem scripts nem estilos
  const cleanHtml = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ");
  const bodyBlocks = [...cleanHtml.matchAll(/<(?:p|li|article|main|section)\b[^>]*>([\s\S]*?)<\/(?:p|li|article|main|section)>/gi)]
    .map((m) => strip(m[1]))
    .filter((t) => t.length > 3 && t.length < 1200)
    .join(" ")
    .slice(0, 15000);

  const links = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].slice(0, 400).map((m) => ({ href: attr(m[0], "href"), text: strip(m[1]) }));

  let instagram = "";
  let facebook = "";
  for (const { href } of links) {
    const url = safeUrl(href);
    if (!url) continue;
    const h = new URL(url);
    const host = h.hostname.replace(/^www\./, "");
    const first = h.pathname.split("/").filter(Boolean)[0] || "";
    if (!instagram && host === "instagram.com" && first && !/^(p|reel|explore|accounts|tv)$/.test(first)) instagram = `https://www.instagram.com/${first}`;
    if (!facebook && host === "facebook.com" && first && !/^(sharer|share|dialog|plugins|tr)/.test(first)) facebook = `https://www.facebook.com/${first}`;
  }

  // Eventos estruturados (schema.org/Event em JSON-LD)
  const eventNames = [];
  let futureEvents = 0;
  const now = Date.now();
  const horizon = now + 120 * 86400000;
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);
    const type = [].concat(node["@type"] || []).join(" ");
    if (/Event/i.test(type)) {
      if (node.name) eventNames.push(String(node.name));
      const t = Date.parse(node.startDate);
      if (!Number.isNaN(t) && t >= now - 86400000 && t <= horizon) futureEvents++;
    }
    for (const k of Object.keys(node)) if (typeof node[k] === "object") visit(node[k]);
  };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      visit(JSON.parse(m[1]));
    } catch {}
  }

  let agendaUrl = "";
  let origin = "";
  try {
    origin = new URL(baseUrl).origin;
  } catch {}
  for (const { href, text } of links) {
    if (!/(agenda|eventos?|concertos?|programa(?:c|ç)ao|programacao|events|shows|gigs|cartaz|lineup|calendario|noites|club)/.test(fold(`${text} ${href}`))) continue;
    const abs = safeUrl(new URL(href, baseUrl).href);
    if (abs && new URL(abs).origin === origin) {
      agendaUrl = abs;
      break;
    }
  }
  const navText = links.map((l) => l.text).filter((t) => t.length < 40).join(" ");
  return { title, description, headings, bodyBlocks, navText, instagram, facebook, eventNames, futureEvents, agendaUrl };
}

// Sites de restaurantes e wine bars falam de jazz ou blues na carta de vinhos, na playlist ou num brunch: isso não faz do sítio um espaço de música.
const RESTAURANT = /\b(restaurante|ementa|menu do dia|carta de vinhos|reservar? mesa|reservas? de mesa|chef|pratos|cozinha|gastronomia|petiscos|tapas|sobremesas|brunch|almoco|degustacao|wine bar|menu de degustacao)\b/g;

export function signalsFromPage(page, agenda) {
  const strong = `${page.title} ${page.description} ${page.headings} ${page.navText} ${agenda ? `${agenda.title} ${agenda.headings}` : ""}`;
  const text = `${strong} ${page.bodyBlocks}`;
  const agendaText = agenda ? `${agenda.title} ${agenda.headings} ${agenda.bodyBlocks}` : "";
  const eventText = [...page.eventNames, ...(agenda ? agenda.eventNames : [])].join(" ");
  const fullText = `${text} ${agendaText} ${eventText}`;
  const events = page.futureEvents + (agenda ? agenda.futureEvents : 0);

  const food = new Set(fold(fullText).match(RESTAURANT) || []);
  const restaurantLike = food.size >= 2;
  // O género só conta se estiver no título, descrição, cabeçalhos, menu ou nos nomes dos eventos (não perdido no meio do texto).
  const genres = [...new Set(detectGenres(`${strong} ${eventText}`))];
  const eventGenres = detectGenres(eventText);

  const signals = [];
  if (hasLive(fullText) && (!restaurantLike || events > 0)) signals.push("site_ao_vivo");
  const keepGenres = restaurantLike ? eventGenres : genres;
  if (keepGenres.length) signals.push("site_genero");
  if (events > 0) signals.push("site_eventos");
  return { signals, genres: keepGenres, events };
}

/* ---------- cache e enriquecimento ---------- */

export const keyOf = (url) => {
  try {
    const u = new URL(url);
    return u.origin + u.pathname.replace(/\/$/, "");
  } catch {
    return "";
  }
};
const FORMAT = 3; // sobe quando as regras dos sinais mudam: obriga a rever os sites
const fresh = (e) => {
  if (!e || e.v !== FORMAT) return false;
  const maxDays = e.ok ? CACHE_DAYS_OK : CACHE_DAYS_FAIL;
  return Date.now() - Date.parse(e.t) < maxDays * 86400000;
};

export async function readCache(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return {};
  }
}
export const writeCache = (file, cache) => writeFile(file, JSON.stringify(cache) + "\n");

async function inspect(website) {
  const home = await politeGet(website);
  if (!home) return { t: new Date().toISOString(), v: FORMAT, ok: false };
  const page = extractPage(home.html, home.url);
  let agenda = null;
  if (page.agendaUrl && page.agendaUrl !== home.url) {
    try {
      const a = await politeGet(page.agendaUrl);
      if (a) agenda = extractPage(a.html, a.url);
    } catch {}
  }
  const { signals, genres, events } = signalsFromPage(page, agenda);
  const evNames = [...page.eventNames, ...(agenda ? agenda.eventNames : [])].slice(0, 8).join(" | ");
  const text = [page.title, page.description, page.headings, agenda ? `${agenda.title} ${agenda.headings}` : "", evNames && `Eventos: ${evNames}`, page.bodyBlocks.slice(0, 500)]
    .filter(Boolean).join(". ").replace(/\s+/g, " ").slice(0, 900);
  return {
    text,
    t: new Date().toISOString(),
    v: FORMAT,
    ok: true,
    signals,
    genres,
    events,
    instagram: page.instagram || agenda?.instagram || "",
    facebook: page.facebook || agenda?.facebook || "",
  };
}

// `items`: espaços (ou candidatos) com `website`. Visita no máximo `limit` sites novos por execução (por omissão 500).
export async function enrichWithWebsites(items, { cache, limit = 150, concurrency = 5 } = {}) {
  const todo = [];
  for (const v of items) {
    const key = keyOf(v.website);
    if (!key) continue;
    if (!fresh(cache[key]) && !todo.some((x) => x.key === key)) todo.push({ key, website: v.website });
  }
  const batch = todo.slice(0, limit);
  console.log(`Sites: ${items.length} com site, ${todo.length} por visitar, a visitar ${batch.length}`);
  let i = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (i < batch.length) {
        const job = batch[i++];
        let res;
        try {
          res = await inspect(job.website);
        } catch (e) {
          res = { t: new Date().toISOString(), v: FORMAT, ok: false };
        }
        // Uma falha passageira não apaga o que já se sabia do site.
        if (res.ok || !(cache[job.key] && cache[job.key].ok)) cache[job.key] = res;
        else cache[job.key] = { ...cache[job.key], t: new Date().toISOString() };
      }
    })
  );
  // Aplica o que está em cache (novo ou antigo)
  let touched = 0;
  for (const v of items) {
    const e = cache[keyOf(v.website)];
    if (!e || !e.ok) continue;
    for (const s of e.signals) if (!v.signals.includes(s)) v.signals.push(s);
    v.genres = [...new Set([...(v.genres || []), ...e.genres])];
    if (!v.instagram && e.instagram) v.instagram = e.instagram;
    if (!v.facebook && e.facebook) v.facebook = e.facebook;
    if (!v.sources.includes("site")) v.sources.push("site");
    rate(v);
    touched++;
  }
  console.log(`Sites: sinais aplicados a ${touched} espaços`);
  return cache;
}
