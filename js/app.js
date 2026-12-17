import { CONFIG } from "./config.js";
import { GENRES, KIND_LABEL, SIGNAL_LABEL, buildQuery, normalize, haversine } from "./classify.mjs";

const $ = (id) => document.getElementById(id);
const COLORS = { music_venue: "#ff2e7e", nightclub: "#a78bfa", bar: "#22d3ee", pub: "#22d3ee", closed: "#64748b" };
const CONF_LABEL = { high: "Confiança alta", medium: "Confiança média", low: "Confiança baixa (espaço generalista)" };
const CONF_RANK = { high: 0, medium: 1, low: 2 };
const LIST_LIMIT = 150;

const state = { projection: "mercator", q: "", genres: new Set(), kinds: new Set(), status: "active", city: "", low: false, pos: null, radius: 0, selected: null };
let all = [];
let filtered = [];
let map;
let mapReady = false;
let byId = new Map();

const strip = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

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
  // Ainda não há ficheiro de dados: vai buscar ao OpenStreetMap diretamente.
  $("loading").textContent = "A obter espaços do OpenStreetMap (pode demorar ~30 s)…";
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
      properties: { id: v.id, cat: v.status === "closed" ? "closed" : v.kind },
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
        "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.2, "circle-color": catColor,
      },
    });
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
    setProjection(state.projection);
    const hashId = decodeURIComponent(location.hash.slice(1));
    if (hashId && byId.has(hashId)) select(hashId);
  });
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
  const b = new maplibregl.LngLatBounds();
  for (const v of list) b.extend([v.lon, v.lat]);
  map.fitBounds(b, { padding: 60, maxZoom: 13, duration: 600 });
}

/* ---------- filtros ---------- */

function applyFilters({ refit = false } = {}) {
  const q = strip(state.q.trim());
  filtered = all.filter((v) => {
    if (state.status !== "all" && v.status !== state.status) return false;
    if (!state.low && v.confidence === "low") return false;
    if (state.kinds.size && !state.kinds.has(v.kind)) return false;
    if (state.genres.size && !v.genres.some((g) => state.genres.has(g))) return false;
    if (state.city && v.city !== state.city) return false;
    if (q && !v._s.includes(q)) return false;
    if (state.pos) {
      v._d = haversine(state.pos[1], state.pos[0], v.lat, v.lon);
      if (state.radius && v._d > state.radius) return false;
    }
    return true;
  });
  filtered.sort((a, b) =>
    state.pos ? a._d - b._d : CONF_RANK[a.confidence] - CONF_RANK[b.confidence] || a.name.localeCompare(b.name, "pt"));
  if (mapReady) map.getSource("venues").setData(toGeoJSON(filtered));
  renderList();
  if (refit) fit(filtered);
}

function renderList() {
  const n = filtered.length.toLocaleString("pt-PT");
  $("count").replaceChildren(h("b", {}, n), filtered.length === 1 ? " espaço encontrado" : " espaços encontrados");
  $("top-count").textContent = `${n} ${filtered.length === 1 ? "espaço" : "espaços"} no mapa`;
  const items = filtered.slice(0, LIST_LIMIT).map((v) =>
    h("li", {},
      h("button", { type: "button", "aria-current": v.id === state.selected ? "true" : null, onclick: () => select(v.id) },
        h("div", { class: "name" }, h("span", { class: "dot", style: `--c:${COLORS[v.status === "closed" ? "closed" : v.kind] || "#94a3b8"}` }), v.name),
        h("div", { class: "meta" },
          [KIND_LABEL[v.kind] || v.kind, v.city, v.genres.map((g) => GENRES[g].label).join(", "),
            v._d != null && state.pos ? `${v._d < 10 ? v._d.toFixed(1) : Math.round(v._d)} km` : ""].filter(Boolean).join(" · ")))));
  if (filtered.length > LIST_LIMIT) {
    items.push(h("li", { class: "more" }, `A mostrar ${LIST_LIMIT} de ${filtered.length}. Usa os filtros ou o mapa para ver os restantes.`));
  }
  if (!filtered.length) items.push(h("li", { class: "more" }, "Nenhum espaço com estes filtros."));
  $("list").replaceChildren(...items);
}

function buildChips() {
  $("genre-chips").replaceChildren(...Object.entries(GENRES).map(([key, g]) =>
    h("button", { type: "button", class: "chip", "aria-pressed": "false", onclick: (e) => toggle(state.genres, key, e.currentTarget) }, g.label)));
  $("kind-chips").replaceChildren(...Object.entries(KIND_LABEL).map(([key, label]) =>
    h("button", { type: "button", class: "chip", "aria-pressed": "false", onclick: (e) => toggle(state.kinds, key, e.currentTarget) }, label)));
}

function toggle(set, key, btn) {
  set.has(key) ? set.delete(key) : set.add(key);
  btn.setAttribute("aria-pressed", String(set.has(key)));
  applyFilters({ refit: true });
}

function buildCities() {
  const counts = new Map();
  for (const v of all) if (v.city) counts.set(v.city, (counts.get(v.city) || 0) + 1);
  const cities = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pt")).slice(0, 300);
  $("city").replaceChildren(h("option", { value: "" }, "Todas"), ...cities.map(([c, n]) => h("option", { value: c }, `${c} (${n})`)));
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
  renderList();
}

const SRC_LABEL = { osm: "OpenStreetMap", overture: "Overture Maps", site: "site do espaço", curadoria: "curadoria", comunidade: "comunidade" };

function renderFicha(v) {
  const link = (href, text) => (href ? h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text) : null);
  const row = (label, value) => (value ? [h("dt", {}, label), h("dd", {}, value)] : []);
  const kind = h("span", { class: "tag kind" }, KIND_LABEL[v.kind] || v.kind);
  const status = h("span", { class: "tag " + (v.status === "closed" ? "closed" : "ok") }, v.status === "closed" ? "Encerrado" : "Ativo");
  const ficha = $("ficha");
  ficha.replaceChildren(...[
    h("button", { class: "close", type: "button", "aria-label": "Fechar ficha", onclick: closeFicha }, "×"),
    h("h2", { class: "title" }, v.name),
    h("div", { class: "tags" }, kind, status,
      ...v.genres.map((g) => h("span", { class: "tag" }, GENRES[g].label)), h("span", { class: "tag" }, CONF_LABEL[v.confidence]), v.verified ? h("span", { class: "tag ok" }, "Verificado") : null),
    h("dl", {}, ...row("Cidade", v.city), ...row("Morada", v.address), ...row("Horário", v.hours), ...row("Descrição", v.description)),
    h("div", { class: "links" },
      link(v.website, "Site oficial"), link(v.instagram, "Instagram"), link(v.facebook, "Facebook"),
      v.osm ? link(`https://www.openstreetmap.org/${v.osm}`, "Ver no OSM") : null,
      v.osm ? link(`https://www.openstreetmap.org/edit?${v.osm.split("/")[0]}=${v.osm.split("/")[1]}`, "Corrigir no OSM") : null,
      CONFIG.repo ? link(`https://github.com/${CONFIG.repo}/issues/new?template=sugerir-espaco.yml&title=${encodeURIComponent("Correção: " + v.name)}`, "Sugerir correção") : null),
    v.note ? h("p", { class: "note" }, v.note) : null,
    (v.signals || []).length
      ? h("div", { class: "why" }, h("h3", {}, "Porque aparece"), h("ul", {}, ...v.signals.map((k) => h("li", {}, SIGNAL_LABEL[k] || k))))
      : null,
    h("p", { class: "note" }, "Fontes: " + (v.sources || ["osm"]).map((k) => SRC_LABEL[k] || k).join(", ") + ". " +
      (v.verified ? "Verificado manualmente." : "Género e confiança estimados automaticamente.")),
  ].filter(Boolean));
  ficha.hidden = false;
  ficha.scrollTop = 0;
}

function closeFicha() {
  state.selected = null;
  $("ficha").hidden = true;
  history.replaceState(null, "", location.pathname + location.search);
  renderList();
}

/* ---------- arranque ---------- */

function wireUI() {
  let t;
  $("q").addEventListener("input", (e) => {
    state.q = e.target.value;
    clearTimeout(t);
    t = setTimeout(() => applyFilters({ refit: state.q.trim().length > 2 }), 200);
  });
  $("city").addEventListener("change", (e) => { state.city = e.target.value; applyFilters({ refit: true }); });
  $("status-seg").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    state.status = b.dataset.s;
    for (const x of $("status-seg").children) x.setAttribute("aria-pressed", String(x === b));
    applyFilters({ refit: true });
  });
  $("proj").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setProjection(b.dataset.p); });
  $("low").addEventListener("change", (e) => { state.low = e.target.checked; applyFilters({ refit: true }); });
  $("radius-seg").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    state.radius = Number(b.dataset.r);
    for (const x of $("radius-seg").children) x.setAttribute("aria-pressed", String(x === b));
    if (state.radius && !state.pos) locate();
    else applyFilters({ refit: true });
  });
  $("near").addEventListener("click", locate);
  $("toggle-panel").addEventListener("click", () => {
    const open = document.body.classList.toggle("panel-open");
    $("toggle-panel").setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("ficha").hidden) closeFicha(); });
}

function locate() {
  if (!navigator.geolocation) return alert("O teu browser não suporta geolocalização.");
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
      alert("Não consegui obter a tua localização.");
    },
    { timeout: 10000 });
}

async function main() {
  document.title = `${CONFIG.siteName} · ${CONFIG.countries.map((c) => CONFIG.countryNames[c] || c).join(", ")}`;
  buildChips();
  wireUI();
  initMap();
  try {
    const { venues, generated, live } = await loadData();
    all = venues;
    for (const v of all) v._s = strip([v.name, v.city, v.address].join(" "));
    byId = new Map(all.map((v) => [v.id, v]));
    buildCities();
    applyFilters({ refit: false });
    $("loading").hidden = true;
    if (mapReady) {
      const hashId = decodeURIComponent(location.hash.slice(1));
      if (hashId && byId.has(hashId)) select(hashId);
    }
  } catch (e) {
    console.error(e);
    $("loading").className = "err";
    $("loading").textContent = "Não foi possível carregar os dados. Tenta novamente daqui a pouco.";
  }
}

main();
