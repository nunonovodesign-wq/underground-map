import { CONFIG } from "./config.js";
import { SIGNAL_LABEL, KIND_LABEL, GENRES, buildQuery, normalize, haversine, starsWith, fixSocials } from "./classify.mjs";
import * as B from "./backend.js";
import * as T from "./taxonomy.js";
import { mergeSite, applyTheme, themeVars, safeLogo, tx } from "./theme.js";
import { openStatus, describe, tzFor } from "./hours.js";
import { LANGS, tr, has, lang, locale, setLang, onLang, initLang } from "./i18n.js";
import * as P from "./panels.js";

const $ = (id) => document.getElementById(id);
const COLORS = { music_venue: "#ff2e7e", nightclub: "#a78bfa", bar: "#22d3ee", pub: "#22d3ee", closed: "#64748b" };
const t = (k) => tx(site, k);
const S = (v) => starsWith(v, site.stars);
const starsEl = (v) => { const n = S(v); return h("span", { class: "stars", title: tr("u.confTitle", { n }) }, "★".repeat(n), h("i", {}, "★".repeat(5 - n))); };
const catOf = (v) => T.kindGroup((v.kinds && v.kinds[0]) || v.kind);
const LIST_LIMIT = 150;

// Espaços que já abriste: ficam marcados só enquanto a página está aberta (ao atualizar a página, as marcas desaparecem).
const seen = new Set();
try { localStorage.removeItem("um-seen"); } catch {}
function markSeen(id) {
  if (seen.has(id)) return false;
  seen.add(id);
  return true;
}

// Aviso discreto (em vez de alert).
let toastTimer;
function toast(msg) {
  let el = document.getElementById("toast");
  if (!el) { el = h("div", { id: "toast", class: "glass", role: "status" }); document.body.append(el); }
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 7000);
}

const state = { projection: "mercator", q: "", genres: new Set(), kinds: new Set(), moreGenres: false, moreKinds: false, city: "", low: false, pos: null, radius: 0, selected: null };
let all = [];
let filtered = [];
let map;
let mapReady = false;
let byId = new Map();
let base = [];
let site = mergeSite(null);

const strip = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}

/* ---------- dados ---------- */

async function overpass(query) {
  let lastErr;
  for (const endpoint of CONFIG.overpassEndpoints) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(query),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return (await res.json()).elements || [];
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

async function loadData() {
  try {
    const r = await fetch(CONFIG.dataUrl, { cache: "no-cache" });
    if (r.ok) {
      const j = await r.json();
      if (j.venues && j.venues.length) return { venues: j.venues, generated: j.generated, live: false };
    }
  } catch {}
  $("loading").textContent = tr("u.loadingOsm");
  const venues = [];
  for (const iso of CONFIG.countries) venues.push(...normalize(await overpass(buildQuery(iso)), iso));
  return { venues, generated: new Date().toISOString(), live: true };
}

/* ---------- mapa ---------- */

function toGeoJSON(list) {
  return {
    type: "FeatureCollection",
    features: list.map((v) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [v.lon, v.lat] },
      properties: { id: v.id, cat: v.status === "closed" ? "closed" : catOf(v), seen: seen.has(v.id) ? 1 : 0 },
    })),
  };
}

function initMap() {
  map = new maplibregl.Map({ container: "map", style: CONFIG.mapStyle, center: CONFIG.center, zoom: CONFIG.zoom, hash: false, attributionControl: { compact: true } });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
  let triedFallback = false;
  map.on("error", (e) => {
    if (!mapReady && !triedFallback && CONFIG.fallbackStyle && !map.isStyleLoaded()) {
      triedFallback = true;
      console.warn("Estilo do mapa indisponível, a usar alternativa.", e.error && e.error.message);
      map.setStyle(CONFIG.fallbackStyle);
    }
  });
  map.on("load", () => {
    map.addSource("venues", { type: "geojson", data: toGeoJSON(filtered), cluster: true, clusterRadius: 45, clusterMaxZoom: 13 });
    const catColor = ["match", ["get", "cat"],
      "music_venue", COLORS.music_venue, "nightclub", COLORS.nightclub, "bar", COLORS.bar, "pub", COLORS.pub, "closed", COLORS.closed, "#94a3b8"];
    map.addLayer({
      id: "clusters-glow", type: "circle", source: "venues", filter: ["has", "point_count"],
      paint: { "circle-color": "#ff2e7e", "circle-opacity": 0.25, "circle-blur": 1, "circle-radius": ["step", ["get", "point_count"], 26, 20, 32, 100, 40] },
    });
    map.addLayer({
      id: "clusters", type: "circle", source: "venues", filter: ["has", "point_count"],
      paint: {
        "circle-color": "#0b0d17", "circle-stroke-color": "#ff2e7e", "circle-stroke-width": 2.5,
        "circle-radius": ["step", ["get", "point_count"], 15, 20, 19, 100, 24],
      },
    });
    map.addLayer({
      id: "points-glow", type: "circle", source: "venues", filter: ["!", ["has", "point_count"]],
      paint: { "circle-color": catColor, "circle-opacity": 0.35, "circle-blur": 1, "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 7, 12, 18] },
    });
    map.addLayer({
      id: "points", type: "circle", source: "venues", filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 3.5, 12, 7],
        "circle-stroke-color": ["case", ["==", ["get", "seen"], 1], "#fde047", "#ffffff"],
        "circle-stroke-width": ["case", ["==", ["get", "seen"], 1], 2.4, 1.2], "circle-color": catColor,
      },
    });
    // Espaço selecionado: bolinha branca grande com halo amarelo, bem diferente dos outros pontos.
    map.addSource("sel", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "sel-glow", type: "circle", source: "sel", paint: { "circle-color": "#fde047", "circle-opacity": 0.4, "circle-blur": 0.7, "circle-radius": 26 } });
    // Nomes das terras como nos mapas normais: as maiores (por população) aparecem logo, as pequenas só com mais zoom.
    map.addSource("places", { type: "geojson", data: placesGeoJSON() });
    // Copia a letra e a cor dos nomes do mapa base, para os nossos nomes ficarem iguais aos dele.
    let font = ["Noto Sans Bold"], color = "#c9ced6";
    try {
      const refs = map.getStyle().layers.filter((l) => l.type === "symbol" && l["source-layer"] === "place");
      const ref = refs.find((l) => /city|town/.test(l.id)) || refs[0];
      if (ref && Array.isArray(ref.layout["text-font"]) && ref.layout["text-font"].every((x) => typeof x === "string")) font = ref.layout["text-font"];
      if (ref && typeof ref.paint["text-color"] === "string") color = ref.paint["text-color"];
    } catch {}
    // Adicionados do mais pequeno para o maior: o que fica por cima ganha nas sobreposições, por isso as grandes têm prioridade.
    for (const [id, min, minPop, maxPop, size, upper] of [["pl-d", 9.5, 0, 10000, 12, false], ["pl-c", 8, 10000, 30000, 13, false], ["pl-b", 6.5, 30000, 100000, 13, true], ["pl-a", 4.5, 100000, 1e10, 14, true]]) {
      try {
        map.addLayer({
          id, type: "symbol", source: "places", minzoom: min, filter: ["all", [">=", ["get", "r"], minPop], ["<", ["get", "r"], maxPop]],
          layout: { "text-field": ["get", "name"], "text-font": font, "text-size": ["interpolate", ["linear"], ["zoom"], 4, size - 3, 12, size + 1, 15, size + 5], "text-transform": upper ? "uppercase" : "none", "symbol-sort-key": ["-", 0, ["get", "r"]], "text-padding": 4, "text-max-width": 7, "text-letter-spacing": upper ? 0.06 : 0 },
          paint: { "text-color": color, "text-halo-color": "#0b0d17", "text-halo-width": 1.6 },
        }, "clusters-glow");
      } catch (e) { console.warn("Nomes de terras indisponíveis:", e.message); break; }
    }
    // O mapa base esconde terras importantes ao aproximar: tira o limite de zoom máximo aos nomes de localidades.
    try {
      for (const l of map.getStyle().layers) if (l.type === "symbol" && l["source-layer"] === "place" && l.maxzoom && l.maxzoom < 24) map.setLayerZoomRange(l.id, l.minzoom || 0, 24);
    } catch {}
    map.addLayer({ id: "sel-dot", type: "circle", source: "sel", paint: { "circle-color": "#ffffff", "circle-radius": 9, "circle-stroke-color": "#fde047", "circle-stroke-width": 4 } });
    try {
      map.addLayer({
        id: "cluster-count", type: "symbol", source: "venues", filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12, "text-font": ["Noto Sans Bold"] },
        paint: { "text-color": "#fff" },
      });
    } catch (e) {
      console.warn("Contagem de clusters indisponível:", e.message);
    }
    map.on("click", "clusters", async (e) => {
      const f = map.queryRenderedFeatures(e.point, { layers: ["clusters"] })[0];
      const zoom = await map.getSource("venues").getClusterExpansionZoom(f.properties.cluster_id);
      map.easeTo({ center: f.geometry.coordinates, zoom: zoom + 0.5 });
    });
    map.on("click", "points", (e) => select(e.features[0].properties.id, { fly: false }));
    for (const l of ["clusters", "points"]) {
      map.on("mouseenter", l, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", l, () => (map.getCanvas().style.cursor = ""));
    }
    mapReady = true;
    paintSelected();
    paintTheme();
    setProjection(state.projection);
    const hashId = decodeURIComponent(location.hash.slice(1));
    if (hashId && byId.has(hashId)) select(hashId);
  });
}

// Terras principais. Esta lista serve até a varredura gerar data/places.json (OSM, com população).
const SEED = [["Lisboa",38.7223,-9.1393,545000],["Porto",41.1496,-8.611,232000],["Vila Nova de Gaia",41.1239,-8.6118,303000],["Amadora",38.7538,-9.2308,175000],["Braga",41.5454,-8.4265,193000],["Setúbal",38.5244,-8.8882,124000],["Coimbra",40.2033,-8.4103,140000],["Funchal",32.6669,-16.9241,105000],["Almada",38.679,-9.1569,177000],["Queluz",38.7566,-9.2545,100000],["Odivelas",38.7928,-9.1833,148000],["Viseu",40.6566,-7.9138,99000],["Aveiro",40.6405,-8.6538,80000],["Leiria",39.7437,-8.8071,128000],["Guimarães",41.4416,-8.2918,158000],["Faro",37.0194,-7.9304,64000],["Évora",38.5714,-7.9135,56000],["Barreiro",38.6631,-9.0724,78000],["Matosinhos",41.1821,-8.6891,175000],["Loures",38.8309,-9.1688,205000],["Seixal",38.6402,-9.1015,166000],["Sintra",38.8029,-9.3817,385000],["Cascais",38.6979,-9.4215,214000],["Oeiras",38.697,-9.3078,175000],["Maia",41.2279,-8.6218,135000],["Gondomar",41.1444,-8.532,168000],["Santa Maria da Feira",40.9267,-8.5481,139000],["São João da Madeira",40.8997,-8.49,22000],["Oliveira de Azeméis",40.8403,-8.477,68000],["Espinho",41.0072,-8.6411,31000],["Ovar",40.8599,-8.6256,55000],["Esposende",41.5333,-8.7833,36000],["Viana do Castelo",41.6918,-8.8345,88000],["Vila Real",41.3006,-7.7441,51000],["Bragança",41.8058,-6.7567,35000],["Guarda",40.5373,-7.2675,41000],["Castelo Branco",39.8222,-7.4909,56000],["Portalegre",39.2967,-7.4285,22000],["Santarém",39.2369,-8.685,62000],["Beja",38.0151,-7.8632,35000],["Tomar",39.602,-8.4097,40000],["Torres Vedras",39.0911,-9.2586,79000],["Caldas da Rainha",39.4033,-9.1342,51000],["Póvoa de Varzim",41.3804,-8.7612,63000],["Vila do Conde",41.3517,-8.749,80000],["Paredes",41.2053,-8.3309,86000],["Valongo",41.1888,-8.4985,94000],["Vila Nova de Famalicão",41.4096,-8.5198,133000],["Barcelos",41.5388,-8.6151,120000],["Penafiel",41.206,-8.284,72000],["Lagos",37.1028,-8.673,31000],["Portimão",37.1386,-8.5377,59000],["Albufeira",37.0885,-8.2503,41000],["Tavira",37.1273,-7.649,26000],["Loulé",37.138,-8.02,70000],["Olhão",37.0262,-7.8413,45000],["Peniche",39.3558,-9.3811,27000],["Figueira da Foz",40.1508,-8.8618,62000],["Covilhã",40.2806,-7.5043,51000],["Chaves",41.7406,-7.4712,40000],["Lamego",41.0966,-7.8084,26000],["Elvas",38.8814,-7.163,23000],["Sines",37.9563,-8.87,14000],["Ponta Delgada",37.7412,-25.6756,68000],["Angra do Heroísmo",38.655,-27.221,35000],["Horta",38.536,-28.63,6000],["Arouca",40.9322,-8.2461,22000],["Vale de Cambra",40.8431,-8.3956,22000],["Albergaria-a-Velha",40.6918,-8.4797,25000]].map(([n, la, lo, p]) => ({ n, la, lo, p, c: "city" }));
let places = SEED;
const placesGeoJSON = () => ({
  type: "FeatureCollection",
  // r = importância: população do OSM; sem população, as cidades valem 40 000 e as vilas 6 000.
  features: places.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lo, p.la] }, properties: { name: p.n, r: p.p || (p.c === "city" ? 40000 : 6000) } })),
});
async function loadPlaces() {
  try {
    const r = await fetch(CONFIG.dataUrl.replace("venues.json", "places.json"), { cache: "no-cache" });
    if (!r.ok) return;
    const j = await r.json();
    if (Array.isArray(j) && j.length > 50) {
      places = j;
      if (mapReady && map.getSource("places")) map.getSource("places").setData(placesGeoJSON());
    }
  } catch {}
}

function paintSelected() {
  if (!mapReady) return;
  const v = state.selected && byId.get(state.selected);
  map.getSource("sel").setData({ type: "FeatureCollection", features: v ? [{ type: "Feature", geometry: { type: "Point", coordinates: [v.lon, v.lat] }, properties: {} }] : [] });
}

function setProjection(type) {
  state.projection = type;
  for (const b of $("proj").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.p === type));
  if (!mapReady) return;
  try {
    map.setProjection({ type });
    if (type === "globe" && map.getZoom() > 5) map.easeTo({ zoom: 3, duration: 800 });
  } catch (e) {
    console.warn("Projeção não suportada:", e.message);
  }
}

function fit(list) {
  if (!mapReady || !list.length) return;
  let pts = list;
  // Enquadra o grupo mais denso (raio de 25 km) e ignora o que está longe, por exemplo "Porto de Mós" ao pesquisar "Porto"
  // ou uma "Santa Maria" noutro distrito ao pesquisar "Santa Maria da Feira".
  if (list.length >= 3) {
    const R = 25;
    let best = [];
    const cands = list.length > 600 ? list.filter((_, i) => i % Math.ceil(list.length / 600) === 0) : list;
    for (const c of cands) {
      const grp = list.filter((v) => Math.abs(v.lat - c.lat) < 0.3 && haversine(c.lat, c.lon, v.lat, v.lon) <= R);
      if (grp.length > best.length) best = grp;
    }
    if (best.length >= Math.ceil(list.length / 2)) pts = best;
  }
  const b = new maplibregl.LngLatBounds();
  for (const v of pts) b.extend([v.lon, v.lat]);
  // No computador o painel tapa a esquerda do mapa: enquadra só a parte visível.
  const r = $("panel").getBoundingClientRect();
  const left = r.width < innerWidth * 0.7 && r.left < 50 ? Math.round(r.right) + 40 : 60;
  map.fitBounds(b, { padding: { top: 90, bottom: 60, left, right: 60 }, maxZoom: pts.length <= 3 ? 16 : 14, duration: 700 });
}

/* ---------- filtros ---------- */

function applyFilters({ refit = false } = {}) {
  const q = strip(state.q.trim());
  filtered = all.filter((v) => {
    if (v.status === "closed") return false; // encerrados definitivamente não aparecem
    if (!state.low && S(v) <= site.stars.hideMax) return false;
    if (state.kinds.size && !kindMatch(v)) return false;
    if (state.genres.size && !genreMatch(v)) return false;
    if (state.city && v.city !== state.city) return false;
    if (q && !v._s.includes(q)) return false;
    if (state.pos) {
      v._d = haversine(state.pos[1], state.pos[0], v.lat, v.lon);
      if (state.radius && v._d > state.radius) return false;
    }
    return true;
  });
  // Sempre: recomendados, depois mais estrelas; em empate, o mais perto (se houver localização) e por fim o nome.
  filtered.sort((a, b) =>
    (b.recommended ? 1 : 0) - (a.recommended ? 1 : 0) || S(b) - S(a) || (state.pos ? a._d - b._d : 0) || a.name.localeCompare(b.name, lang()));
  if (mapReady) map.getSource("venues").setData(toGeoJSON(filtered));
  renderList();
  updateTabbar();
  syncCityInput();
  if (refit) fit(filtered);
}

function updateTabbar() {
  const n = state.genres.size + state.kinds.size + (state.radius ? 1 : 0) + (state.low ? 1 : 0) + (state.city ? 1 : 0) + (state.q ? 1 : 0);
  const badge = $("tab-badge");
  badge.hidden = !n; badge.textContent = String(n);
  $("tab-clear").hidden = !n;
  $("tab-count").textContent = filtered.length.toLocaleString(locale());
  $("tab-filters-l").textContent = t("filters");
  $("tab-list-l").textContent = tr("u.tabList");
  $("tab-clear-l").textContent = tr("u.tabClear");
}

function renderList() {
  const n = filtered.length.toLocaleString(locale());
  $("count").replaceChildren(h("b", {}, n), " " + (filtered.length === 1 ? t("countOne") : t("countMany")));
  $("top-count").textContent = tr(filtered.length === 1 ? "u.topOne" : "u.topMany", { n });
  const items = filtered.slice(0, LIST_LIMIT).map((v) =>
    h("li", {},
      h("button", { type: "button", class: seen.has(v.id) ? "seen" : null, "aria-current": v.id === state.selected ? "true" : null, onclick: () => select(v.id) },
        h("div", { class: "name" }, h("span", { class: "dot", style: `--c:${COLORS[catOf(v)] || "#94a3b8"}` }), v.name, starsEl(v), v.recommended ? h("span", { class: "rec" }, tr("u.recommended")) : null),
        h("div", { class: "meta" },
          [v.kinds.map(T.kindLabel).join(", "), v.city, v.genres.map(T.genreLabel).join(", "),
            v._d != null && state.pos ? `${v._d < 10 ? v._d.toFixed(1) : Math.round(v._d)} km` : ""].filter(Boolean).join(" · ")))));
  if (filtered.length > LIST_LIMIT) {
    items.push(h("li", { class: "more" }, tr("u.moreLimit", { n: LIST_LIMIT, m: filtered.length })));
  }
  if (!filtered.length) items.push(h("li", { class: "more" }, t("noResults")));
  $("list").replaceChildren(...items);
}

function chip(set, key, label) {
  return h("button", { type: "button", class: "chip", "aria-pressed": String(set.has(key)), onclick: (e) => toggle(set, key, e.currentTarget) }, label);
}
function buildChips() {
  const gs = T.genres().filter((g) => !g.hidden);
  const main = gs.filter((g) => g.tier === "main");
  const more = gs.filter((g) => g.tier === "more");
  if ([...state.genres].some((k) => more.some((g) => g.key === k))) state.moreGenres = true;
  const toggleMore = h("button", { type: "button", class: "chip ghost", "aria-expanded": String(state.moreGenres), onclick: () => { state.moreGenres = !state.moreGenres; buildChips(); } },
    state.moreGenres ? t("lessGenres") : t("moreGenres"));
  $("genre-chips").replaceChildren(...main.map((g) => chip(state.genres, g.key, g.label)),
    ...(more.length ? [toggleMore] : []), ...(state.moreGenres ? more.map((g) => chip(state.genres, g.key, g.label)) : []));
  const ks = T.kinds().filter((k) => !k.hidden);
  // Géneros e tipos que não são dos básicos (os extra e os que o administrador acrescenta) funcionam também como termos de
  // pesquisa: o nome do chip (partes separadas por "/" ou ",") é procurado no texto do espaço.
  const termsRe = (labels) => {
    const terms = [...new Set(labels.flatMap((l) => String(l || "").split(/[\/,;]/)).map((x) => strip(x).trim()).filter((x) => x.length >= 3))];
    return terms.length ? new RegExp(`(^|[^a-z0-9])(${terms.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})([^a-z0-9]|$)`) : null;
  };
  state.kindTerms = new Map();
  for (const k of ks) if (!(k.key in KIND_LABEL)) { const re = termsRe([k.label, k.edit]); if (re) state.kindTerms.set(k.key, re); }
  state.genreTerms = new Map();
  for (const g of T.genres()) if (!(g.key in GENRES)) { const re = termsRe([g.label, g.edit]); if (re) state.genreTerms.set(g.key, re); }
  // Duas linhas à vista; os restantes tipos abrem em "Mais tipos de espaço".
  const KMAIN = 6;
  const kMain = ks.slice(0, KMAIN), kMore = ks.slice(KMAIN);
  if ([...state.kinds].some((k) => kMore.some((x) => x.key === k))) state.moreKinds = true;
  const kToggle = h("button", { type: "button", class: "chip ghost", "aria-expanded": String(state.moreKinds), onclick: () => { state.moreKinds = !state.moreKinds; buildChips(); } },
    tr(state.moreKinds ? "u.lessKinds" : "u.moreKinds"));
  $("kind-chips").replaceChildren(...kMain.map((k) => chip(state.kinds, k.key, k.label)),
    ...(kMore.length ? [kToggle] : []), ...(state.moreKinds ? kMore.map((k) => chip(state.kinds, k.key, k.label)) : []));
}

const kindMatch = (v) => {
  for (const k of state.kinds) {
    if (v.kinds.includes(k)) return true;
    const re = state.kindTerms && state.kindTerms.get(k);
    if (re && re.test(v._f)) return true;
  }
  return false;
};
const genreMatch = (v) => {
  for (const g of state.genres) {
    if (v.genres.includes(g)) return true;
    const re = state.genreTerms && state.genreTerms.get(g);
    if (re && re.test(v._f)) return true;
  }
  return false;
};

function toggle(set, key, btn) {
  set.has(key) ? set.delete(key) : set.add(key);
  btn.setAttribute("aria-pressed", String(set.has(key)));
  applyFilters({ refit: false });
}

function buildCities() {
  const counts = new Map();
  for (const v of all) if (v.city) counts.set(v.city, (counts.get(v.city) || 0) + 1);
  const cities = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], lang())).slice(0, 300);
  $("city").replaceChildren(h("option", { value: "" }, t("cityAll")), ...cities.map(([c, n]) => h("option", { value: c }, `${c} (${n})`)));
  $("city").value = state.city;
  state.cityList = [...counts].map(([c, n]) => ({ c, n, s: strip(c) }));
  syncCityInput();
}

/* Cidade: caixa onde escreves e a lista vai filtrando (sem acentos nem maiúsculas). */
function syncCityInput() {
  const q = $("city-q");
  if (q && document.activeElement !== q) q.value = state.city || "";
  if (q) q.placeholder = t("cityAll");
}
function setupCityCombo() {
  const q = $("city-q"), dd = $("city-dd");
  let items = [], idx = -1;
  const pick = (c) => {
    state.city = c; state.nearSort = false;
    $("city").value = c;
    q.value = c; dd.hidden = true; q.setAttribute("aria-expanded", "false");
    q.blur();
    applyFilters({ refit: true });
  };
  const render = () => {
    const s = strip(q.value).trim();
    const list = (state.cityList || []).filter((x) => !s || x.s.includes(s));
    const rank = (x) => (x.s.startsWith(s) ? 0 : x.s.split(/[\s,-]+/).some((w) => w.startsWith(s)) ? 1 : 2);
    list.sort((a, b) => (s ? rank(a) - rank(b) : 0) || b.n - a.n || a.c.localeCompare(b.c, lang()));
    items = [{ c: "", n: all.length, label: t("cityAll") }, ...list.slice(0, 40).map((x) => ({ c: x.c, n: x.n, label: x.c }))];
    if (s) items = items.slice(1);
    idx = items.length ? 0 : -1;
    dd.replaceChildren(...items.map((it, i) => h("li", { role: "option", "aria-selected": String(i === idx), onmousedown: (e) => { e.preventDefault(); pick(it.c); } },
      h("span", {}, it.label), h("small", {}, String(it.n)))));
    if (!items.length) dd.replaceChildren(h("li", { class: "none" }, t("noResults")));
    dd.hidden = false; q.setAttribute("aria-expanded", "true");
  };
  const mark = () => [...dd.children].forEach((li, i) => { li.setAttribute("aria-selected", String(i === idx)); if (i === idx) li.scrollIntoView({ block: "nearest" }); });
  q.addEventListener("focus", () => { q.select(); render(); });
  q.addEventListener("input", render);
  q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (dd.hidden) render(); idx = Math.min(items.length - 1, idx + 1); mark(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); idx = Math.max(0, idx - 1); mark(); }
    else if (e.key === "Enter") { e.preventDefault(); if (items[idx]) pick(items[idx].c); }
    else if (e.key === "Escape") { dd.hidden = true; q.value = state.city || ""; q.blur(); }
  });
  q.addEventListener("blur", () => { dd.hidden = true; q.setAttribute("aria-expanded", "false"); q.value = state.city || ""; });
}

/* ---------- ficha ---------- */

function select(id, { fly = true } = {}) {
  const v = byId.get(id);
  if (!v) return;
  state.selected = id;
  history.replaceState(null, "", "#" + encodeURIComponent(id));
  if (fly && mapReady) map.flyTo({ center: [v.lon, v.lat], zoom: Math.max(map.getZoom(), 15), duration: 900 });
  document.body.classList.remove("panel-open");
  $("toggle-panel").setAttribute("aria-expanded", "false");
  renderFicha(v);
  const firstTime = markSeen(id);
  paintSelected();
  if (firstTime && mapReady) map.getSource("venues").setData(toGeoJSON(filtered));
  renderList();
}

const srcLabel = (k) => (k === "osm" ? "OpenStreetMap" : k === "overture" ? "Overture Maps" : k === "fsq" ? "Foursquare" : has("u.src." + k) ? tr("u.src." + k) : tr("u.src." + k, null, k));
const signalLabel = (k) => (has("s." + k) ? tr("s." + k) : SIGNAL_LABEL[k] || k);

function directionsBtn(v) {
  const ua = navigator.userAgent;
  const ll = `${v.lat},${v.lon}`;
  const links = [
    ["Google Maps", `https://www.google.com/maps/dir/?api=1&destination=${ll}&travelmode=driving`],
    ["Waze", `https://waze.com/ul?ll=${ll}&navigate=yes`],
  ];
  if (/iPhone|iPad|iPod/i.test(ua)) links.push(["Apple Maps", `https://maps.apple.com/?daddr=${ll}&dirflg=d`]);
  if (/Android/i.test(ua)) links.push([tr("u.otherApp"), `geo:${ll}?q=${ll}(${encodeURIComponent(v.name)})`]);
  const menu = h("div", { class: "more-menu", hidden: true }, ...links.map(([label, href]) =>
    h("a", { href, target: href.startsWith("http") ? "_blank" : null, rel: "noopener noreferrer", onclick: () => { menu.hidden = true; } }, label)));
  const away = (e) => { if (!menu.contains(e.target) && !btn.contains(e.target)) { menu.hidden = true; document.removeEventListener("pointerdown", away); } };
  const btn = h("button", { type: "button", class: "primary", "aria-haspopup": "true", onclick: () => {
    menu.hidden = !menu.hidden;
    if (!menu.hidden) document.addEventListener("pointerdown", away);
  } }, t("fDirections"));
  return [btn, menu];
}

function fichaActions(v) {
  const items = [...directionsBtn(v)];
  if (B.enabled && B.ready()) {
    items.push(h("button", { type: "button", onclick: () => P.suggest(v) }, P.isAdmin() ? "Alterar espaço" : t("fSuggestChange")));
    if (P.isAdmin()) {
      items.push(h("button", {
        type: "button",
        style: "color:#ff4d6d;border-color:rgba(255,77,109,0.4)",
        onclick: async () => {
          if (!confirm(`Eliminar "${v.name}" do mapa?`)) return;
          try {
            await B.hideVenue(v);
            closeFicha();
            await reloadExtras();
          } catch (e) {
            alert(e.message || "Erro ao eliminar espaço.");
          }
        }
      }, "Eliminar espaço"));
    }
  }
  return h("div", { class: "actions" }, ...items);
}

function fichaOsmLinks(v) {
  if (!B.enabled || !B.ready() || !P.isLoggedIn() || !v.osm) return null;
  const [osmType, osmId] = v.osm.split("/");
  const linkStyle = "color:inherit;text-decoration:underline;text-underline-offset:2px;opacity:0.85";
  return h("p", { class: "note", style: "margin-top:8px;margin-bottom:4px;font-size:12px" },
    "OpenStreetMap: ",
    h("a", { href: `https://www.openstreetmap.org/${v.osm}`, target: "_blank", rel: "noopener noreferrer", style: linkStyle }, tr("u.osmView")),
    " · ",
    h("a", { href: `https://www.openstreetmap.org/edit?${osmType}=${osmId}`, target: "_blank", rel: "noopener noreferrer", style: linkStyle }, tr("u.osmFix"))
  );
}

function renderFicha(v) {
  const link = (href, text) => (href ? h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text) : null);
  const row = (label, value) => (value ? [h("dt", {}, label), h("dd", {}, value)] : []);
  const kinds = v.kinds.map((k) => h("span", { class: "tag kind" }, T.kindLabel(k)));
  const os = v.hours ? openStatus(v.hours, { tz: tzFor(v) }) : null;
  const detail = describe(os, tr);
  const status = os ? h("span", { class: "tag " + (os.open ? "ok" : "closed"), title: detail }, os.open ? t("fOpen") : t("fClosed"), detail ? h("small", {}, "· " + detail) : null) : null;
  const ficha = $("ficha");
  ficha.replaceChildren(...[
    h("button", { class: "close", type: "button", "aria-label": tr("u.closeFicha"), onclick: closeFicha }, "×"),
    h("h2", { class: "title" }, v.name),
    h("div", { class: "tags" }, ...kinds, status,
      ...v.genres.map((g) => h("span", { class: "tag" }, T.genreLabel(g))), v.recommended ? h("span", { class: "tag rec" }, tr("u.recommended")) : null, v.verified ? h("span", { class: "tag ok" }, tr("u.verified")) : null),
    h("div", { class: "rating" }, starsEl(v), t("fRating")),
    h("dl", {}, ...row(t("fCity"), v.city), ...row(t("fAddress"), v.address), ...row(t("fHours"), v.hours), ...row(t("fDesc"), v.description)),
    h("div", { class: "links" },
      link(v.website, t("fWebsite")), link(v.instagram, "Instagram"), link(v.facebook, "Facebook")),
    fichaActions(v),
    fichaOsmLinks(v),
    v.note ? h("p", { class: "note" }, v.note) : null,
    (v.signals || []).length
      ? h("div", { class: "why" }, h("h3", {}, t("fWhy")), h("ul", {}, ...v.signals.map((k) => h("li", {}, signalLabel(k)))))
      : null,
    h("p", { class: "note" }, tr("u.sources") + ": " + (v.sources || ["osm"]).map(srcLabel).join(", ") + ". " +
      (v.verified ? tr("u.verifiedManual") : tr("u.estimated"))),
  ].filter(Boolean));
  ficha.hidden = false;
  ficha.scrollTop = 0;
}

function closeFicha() {
  state.selected = null;
  $("ficha").hidden = true;
  history.replaceState(null, "", location.pathname + location.search);
  paintSelected();
  renderList();
}

/* ---------- arranque ---------- */

function wireUI() {
  let t;
  $("q").addEventListener("input", (e) => {
    state.q = e.target.value;
    clearTimeout(t);
    t = setTimeout(() => applyFilters({ refit: false }), 250);
  });
  // O mapa só se mexe quando acabas de escrever e carregas em Enter (ou na lupa).
  const goSearch = () => { clearTimeout(t); applyFilters({ refit: state.q.trim().length >= 1 }); };
  $("q").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); goSearch(); e.target.blur(); } });
  document.querySelector(".search svg").addEventListener("click", goSearch);
  setupCityCombo();
  $("city").addEventListener("change", (e) => { state.city = e.target.value; state.nearSort = false; applyFilters({ refit: true }); });
  $("proj").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setProjection(b.dataset.p); });
  $("low").addEventListener("change", (e) => { state.low = e.target.checked; applyFilters({ refit: false }); });
  $("radius-seg").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    state.radius = Number(b.dataset.r);
    state.nearSort = false;
    for (const x of $("radius-seg").children) x.setAttribute("aria-pressed", String(x === b));
    if (state.radius && !state.pos) locate();
    else applyFilters({ refit: false });
  });
  $("near").addEventListener("click", () => { state.nearSort = true; locate(); });
  $("toggle-panel").addEventListener("click", () => {
    const open = document.body.classList.toggle("panel-open");
    $("toggle-panel").setAttribute("aria-expanded", String(open));
  });
  $("close-panel").addEventListener("click", closePanel);
  // Barra inferior (telemóvel): Filtros, Lista e Limpar.
  const openPanel = (toList) => {
    closeFicha();
    document.body.classList.add("panel-open");
    $("toggle-panel").setAttribute("aria-expanded", "true");
    const sc = $("panel").querySelector(".scroll");
    setTimeout(() => { if (sc) sc.scrollTo({ top: toList ? $("count").offsetTop - 50 : 0, behavior: "smooth" }); }, 60);
  };
  const panelOpen = () => document.body.classList.contains("panel-open");
  $("tab-filters").addEventListener("click", () => (panelOpen() ? closePanel() : openPanel(false)));
  $("tab-list").addEventListener("click", () => openPanel(true));
  $("tab-clear").addEventListener("click", () => {
    state.genres.clear(); state.kinds.clear(); state.radius = 0; state.nearSort = false; state.low = false; state.city = ""; state.q = "";
    $("low").checked = false; $("city").value = ""; $("q").value = "";
    for (const x of $("radius-seg").children) x.setAttribute("aria-pressed", String(x.dataset.r === "0"));
    buildChips();
    applyFilters({ refit: false });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("ficha").hidden) closeFicha();
    else if (document.body.classList.contains("panel-open")) closePanel();
  });
}

function closePanel() {
  document.body.classList.remove("panel-open");
  $("toggle-panel").setAttribute("aria-expanded", "false");
}

function locate() {
  if (!navigator.geolocation) return toast(tr("u.noGeo"));
  $("near").disabled = true;
  navigator.geolocation.getCurrentPosition(
    (p) => {
      state.pos = [p.coords.longitude, p.coords.latitude];
      $("near").disabled = false;
      applyFilters();
      if (mapReady) map.flyTo({ center: state.pos, zoom: state.radius > 50 ? 8 : 11 });
    },
    () => {
      $("near").disabled = false;
      state.radius = 0;
      for (const x of $("radius-seg").children) x.setAttribute("aria-pressed", String(x.dataset.r === "0"));
      toast(tr("u.geoNeeded"));
    },
    { timeout: 10000 });
}

// Ao abrir: se o browser deixar, centra o mapa onde estás (sem perguntar de novo se já recusaste).
async function autoLocate() {
  if (!navigator.geolocation || state.selected || state.pos) return;
  try {
    const p = navigator.permissions && (await navigator.permissions.query({ name: "geolocation" }));
    if (p && p.state === "denied") return;
  } catch {}
  navigator.geolocation.getCurrentPosition(
    (p) => {
      if (state.selected) return;
      state.pos = [p.coords.longitude, p.coords.latitude];
      // A lista passa a ser da tua cidade (a do espaço mais próximo, se estiver a menos de 15 km). Em "Todas" voltas ao país.
      if (!state.city) {
        let best = null, bd = 15;
        for (const v of all) {
          if (!v.city) continue;
          const d = haversine(state.pos[1], state.pos[0], v.lat, v.lon);
          if (d < bd) { bd = d; best = v.city; }
        }
        if (best) { state.city = best; $("city").value = best; }
      }
      applyFilters({ refit: false });
      const go = () => map.flyTo({ center: state.pos, zoom: 12.5, duration: 1200 });
      mapReady ? go() : map.once("load", go);
    },
    () => {},
    { timeout: 8000, maximumAge: 600000 });
}

/* ---------- aspeto e textos editáveis ---------- */

function paintTheme() {
  if (!mapReady) return;
  const c = ["--pink", "--violet", "--cyan"].map((k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim());
  COLORS.music_venue = c[0]; COLORS.nightclub = c[1]; COLORS.bar = c[2]; COLORS.pub = c[2];
  const catColor = ["match", ["get", "cat"], "music_venue", c[0], "nightclub", c[1], "bar", c[2], "pub", c[2], "closed", COLORS.closed, "#94a3b8"];
  try {
    map.setPaintProperty("clusters-glow", "circle-color", c[0]);
    map.setPaintProperty("clusters", "circle-stroke-color", c[0]);
    map.setPaintProperty("points-glow", "circle-color", catColor);
    map.setPaintProperty("points", "circle-color", catColor);
  } catch {}
}

// Textos fixos do HTML: dependem da língua e (em português) do que o administrador editou.
function applyStatic() {
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll("[data-tp]")) el.placeholder = t(el.dataset.tp);
  for (const el of document.querySelectorAll("[data-i]")) el.textContent = tr(el.dataset.i);
  for (const el of document.querySelectorAll("[data-ia]")) { const [attr, key] = el.dataset.ia.split(":"); el.setAttribute(attr, tr(key)); }
  for (const el of document.querySelectorAll("[data-kind]")) el.textContent = T.kindLabel(el.dataset.kind);
  for (const el of document.querySelectorAll(".lang-trigger .lc")) el.textContent = lang().toUpperCase();
  $("suggest").textContent = t("suggest");
}

function langMenu(anchor) {
  document.querySelector(".umenu.lang")?.remove();
  const close = () => { m.remove(); document.removeEventListener("pointerdown", away); };
  const away = (e) => { if (!m.contains(e.target) && !anchor.contains(e.target)) close(); };
  const m = h("div", { class: "umenu lang glass", role: "menu", "aria-label": tr("u.lang") },
    ...LANGS.map((l) => h("button", { type: "button", role: "menuitem", class: l.code === lang() ? "on" : null, onclick: () => { close(); setLang(l.code); } }, (l.code === lang() ? "✓ " : "") + l.name)));
  document.body.append(m);
  setTimeout(() => document.addEventListener("pointerdown", away), 0);
}

// As últimas definições ficam neste aparelho: na visita seguinte as cores e o nome aparecem logo, sem o salto das cores originais.
function rememberSite(raw) {
  try {
    localStorage.setItem("um-site", JSON.stringify(raw));
    localStorage.setItem("um-theme", JSON.stringify({ v: themeVars(site) }));
  } catch {}
}
function paintBrand(s) {
  $("brand1").textContent = s.brand1;
  $("brand2").textContent = s.brand2;
  const logo = safeLogo(s.logo);
  $("logo-img").hidden = !logo;
  if (logo) $("logo-img").src = logo;
  $("logo-mark").hidden = !!logo;
  $("logo-word").hidden = !!(logo && s.logoOnly);
}

let previewing = false;
function applySite(next) {
  site = mergeSite(next);
  if (!previewing) P.setCtxSite(site);
  T.setSite(site);
  applyTheme(site);
  paintBrand(site);
  if (!previewing) { rememberSite(next); document.documentElement.classList.remove("pre"); }
  applyStatic();
  $("foot-custom").textContent = site.texts.footer || "";
  $("foot-custom").hidden = !site.texts.footer;
  document.title = `${site.brand1} ${site.brand2} · ${CONFIG.countries.map((c) => CONFIG.countryNames[c] || c).join(", ")}`;
  buildChips();
  paintTheme();
  P.relabel(site);
  if (all.length) applyFilters({ refit: false });
}

/* ---------- espaços da comunidade e correções aprovadas ---------- */

function mergeExtras(venues, community, overrides) {
  const list = structuredClone(venues);
  const idx = new Map(list.map((v) => [v.id, v]));
  for (const o of overrides) {
    const v = idx.get(o.venue_id);
    if (!v) continue;
    if (o.data && o.data.hidden) {
      idx.delete(o.venue_id);
      continue;
    }
    Object.assign(v, B.sanitizeData(o.data));
    v.verified = true;
    if (!Array.isArray(v.sources)) v.sources = [];
    if (!v.sources.includes("comunidade")) v.sources.push("comunidade");
    if (v.confidence === "low") v.confidence = "medium";
  }
  const result = [...idx.values()];
  const ovById = new Map(overrides.map((o) => [o.venue_id, o]));
  for (const c of community) {
    const d = B.sanitizeData({ ...c.data, lat: c.lat, lon: c.lon });
    if (!d.name || d.lat == null) continue;
    const cid = String(c.id).replace(/[^a-z0-9]/gi, "").slice(0, 20);
    const ov = ovById.get(cid);
    if (ov && ov.data && ov.data.hidden) continue;
    result.push({
      id: cid, osm: "", status: "active", hours: "", description: "", signals: [], sources: ["comunidade"],
      verified: true, score: 3, confidence: "high", country: "PT", kind: "bar", city: "", address: "", website: "", instagram: "", facebook: "", genres: [], ...d, ...(ov ? B.sanitizeData(ov.data) : {}),
    });
  }
  return result;
}

async function reloadExtras() {
  const [community, overrides] = await Promise.all([B.loadCommunity(), B.loadOverrides()]);
  setVenues(mergeExtras(base, community, overrides));
}

function setVenues(list) {
  all = list;
  for (const v of all) {
    if (!Array.isArray(v.kinds) || !v.kinds.length) v.kinds = [v.kind || "bar"];
    fixSocials(v);
    v._s = strip(v.name);
    v._f = strip([v.name, v.city, v.address, v.description, v.note, v.website, v.instagram, v.facebook, (v.genres || []).map(T.genreLabel).join(" "), v.kinds.map(T.kindLabel).join(" ")].join(" "));
  }
  byId = new Map(all.map((v) => [v.id, v]));
  buildCities();
  applyFilters({ refit: false });
  if (state.selected && byId.has(state.selected)) renderFicha(byId.get(state.selected));
}

async function main() {
  document.title = `${CONFIG.siteName} · ${CONFIG.countries.map((c) => CONFIG.countryNames[c] || c).join(", ")}`;
  initLang();
  try {
    const cached = JSON.parse(localStorage.getItem("um-site") || "null");
    if (cached) { site = mergeSite(cached); applyTheme(site); paintBrand(site); }
  } catch {}
  T.setSite(site);
  applyStatic();
  buildChips();
  wireUI();
  for (const b of document.querySelectorAll(".lang-trigger")) b.addEventListener("click", () => langMenu(b));
  onLang(() => {
    applyStatic();
    buildChips();
    buildCities();
    applyFilters({ refit: false });
    if (state.selected && byId.has(state.selected)) renderFicha(byId.get(state.selected));
    P.relabel(site);
  });
  initMap();
  loadPlaces();
  const backendReady = await B.init();
  if (backendReady) {
    $("suggest").hidden = false;
    $("suggest").addEventListener("click", () => P.suggest());
    B.loadSite().then((saved) => { if (saved) applySite(saved); document.documentElement.classList.remove("pre"); });
  } else document.documentElement.classList.remove("pre");
  await P.initPanels({
    site,
    setSite: (s) => applySite(s),
    preview: (s) => { previewing = true; applySite(s); previewing = false; },
    onDataChanged: () => reloadExtras(),
    pickPoint: (cb) => {
      document.body.classList.remove("panel-open");
      closeFicha();
      toast(tr("u.pickPoint"));
      const cv = map.getCanvas();
      cv.style.cursor = "crosshair";
      map.once("click", (e) => { cv.style.cursor = ""; cb({ lat: Math.round(e.lngLat.lat * 1e6) / 1e6, lon: Math.round(e.lngLat.lng * 1e6) / 1e6 }); });
    },
    getVenue: (id) => byId.get(id) || null,
    getAll: () => all,
    onAuthChange: () => { if (state.selected && byId.has(state.selected)) renderFicha(byId.get(state.selected)); },
  });
  try {
    const { venues } = await loadData();
    base = venues;
    if (backendReady) await reloadExtras();
    else setVenues(base);
    $("loading").hidden = true;
    if (mapReady) {
      const hashId = decodeURIComponent(location.hash.slice(1));
      if (hashId && byId.has(hashId)) select(hashId);
    }
    autoLocate();
  } catch (e) {
    console.error(e);
    $("loading").className = "err";
    $("loading").textContent = tr("u.loadErr");
  }
}

main();
