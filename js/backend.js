// Ligação ao Supabase: contas, definições do site, sugestões e espaços da comunidade.
import { CONFIG } from "./config.js";
import { safeUrl } from "./classify.mjs";

export const enabled = !!(CONFIG.supabaseUrl && CONFIG.supabaseKey);
let sb = null;

export async function init() {
  if (!enabled) return false;
  try {
    const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
    sb = createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    return true;
  } catch (e) {
    console.warn("Supabase indisponível:", e.message);
    return false;
  }
}
export const ready = () => !!sb;

const ok = ({ data, error }) => {
  if (error) throw error;
  return data;
};

/* ---------- contas ---------- */
export async function session() {
  return sb ? (await sb.auth.getSession()).data.session : null;
}
export function onAuth(cb) {
  if (sb) sb.auth.onAuthStateChange((_e, s) => cb(s));
}
export async function profile() {
  const s = await session();
  if (!s) return null;
  const row = ok(await sb.from("profiles").select("name,is_admin").eq("id", s.user.id).maybeSingle());
  return { id: s.user.id, email: s.user.email, name: (row && row.name) || (s.user.user_metadata && s.user.user_metadata.name) || "", isAdmin: !!(row && row.is_admin) };
}
export async function signUp(name, email, password) {
  const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name } } });
  if (error) throw error;
  if (data.session) return { done: true };
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error("User already registered");
  return { needsCode: true };
}
export async function verify(email, code) {
  const { error } = await sb.auth.verifyOtp({ email, token: String(code).trim(), type: "signup" });
  if (error) throw error;
}
export async function resend(email) {
  const { error } = await sb.auth.resend({ type: "signup", email });
  if (error) throw error;
}
export async function signIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
}
export const signOut = () => sb.auth.signOut();

/* ---------- definições do site ---------- */
export async function loadSite() {
  if (!sb) return null;
  try {
    const row = ok(await sb.from("settings").select("value").eq("key", "site").maybeSingle());
    return row ? row.value : null;
  } catch (e) {
    console.warn("Definições:", e.message);
    return null;
  }
}
export async function saveSite(value) {
  ok(await sb.from("settings").upsert({ key: "site", value, updated_at: new Date().toISOString() }));
}

/* ---------- espaços da comunidade ---------- */
export async function loadCommunity() {
  if (!sb) return [];
  try {
    return ok(await sb.from("community_venues").select("id,data,lat,lon")) || [];
  } catch (e) {
    console.warn("Comunidade:", e.message);
    return [];
  }
}
export async function loadOverrides() {
  if (!sb) return [];
  try {
    return ok(await sb.from("venue_overrides").select("venue_id,data")) || [];
  } catch (e) {
    console.warn("Correções:", e.message);
    return [];
  }
}

const KEY = /^[a-z0-9_]{1,40}$/;
const text = (v, n) => String(v ?? "").replace(/[<>]/g, "").trim().slice(0, n);
const handle = (v, host) => {
  const t = String(v || "").trim();
  if (!t) return "";
  if (/^@?[\w.]+$/.test(t)) return `https://www.${host}/${t.replace(/^@/, "")}`;
  return safeUrl(t);
};
const keys = (a, max) => [...new Set((Array.isArray(a) ? a : []).filter((k) => typeof k === "string" && KEY.test(k)))].slice(0, max);
// Géneros ou tipos novos propostos: { chave: "Nome" } (no máximo 5, com nomes curtos).
export function sanitizeNew(o) {
  const out = {};
  if (o && typeof o === "object") for (const [k, l] of Object.entries(o).slice(0, 5)) if (KEY.test(k) && text(l, 30)) out[k] = text(l, 30);
  return out;
}
// Tudo o que vem da base de dados é tratado como não fiável.
export function sanitizeData(d) {
  d = d && typeof d === "object" ? d : {};
  const o = {};
  if (d.name) o.name = text(d.name, 120);
  const ks = keys(d.kinds, 6);
  if (ks.length) { o.kinds = ks; o.kind = ks[0]; }
  else if (typeof d.kind === "string" && KEY.test(d.kind)) o.kind = d.kind;
  if ("city" in d) o.city = text(d.city, 80);
  if ("address" in d) o.address = text(d.address, 200);
  if ("hours" in d) o.hours = text(d.hours, 200);
  if ("website" in d) o.website = safeUrl(d.website);
  if ("instagram" in d) o.instagram = handle(d.instagram, "instagram.com");
  if ("facebook" in d) o.facebook = handle(d.facebook, "facebook.com");
  if (Array.isArray(d.genres)) o.genres = keys(d.genres, 10);
  if (d.country) o.country = text(d.country, 2).toUpperCase();
  if (Number.isFinite(Number(d.lat)) && Number.isFinite(Number(d.lon))) {
    o.lat = Math.round(Number(d.lat) * 1e6) / 1e6;
    o.lon = Math.round(Number(d.lon) * 1e6) / 1e6;
  }
  if ("recommended" in d) o.recommended = d.recommended === true;
  if (d.hidden === true) o.hidden = true;
  return o;
}
export const cleanHandle = handle;

/* ---------- sugestões ---------- */
export async function submit(kind, venueId, data) {
  const s = await session();
  if (!s) throw new Error("Precisas de entrar primeiro.");
  return ok(await sb.from("submissions").insert({ user_id: s.user.id, email: s.user.email, kind, venue_id: venueId || null, data }).select("id").single());
}
export async function mySubmissions() {
  return ok(await sb.from("submissions").select("*").order("created_at", { ascending: false }).limit(50)) || [];
}
export async function pendingSubmissions() {
  return ok(await sb.from("submissions").select("*").eq("status", "pending").order("created_at", { ascending: true })) || [];
}
export async function reviewedSubmissions() {
  return ok(await sb.from("submissions").select("*").neq("status", "pending").order("reviewed_at", { ascending: false }).limit(20)) || [];
}
export async function review(id, decision, note, { notify = true } = {}) {
  ok(await sb.rpc("review_submission", { p_id: id, p_decision: decision, p_note: note || null }));
  if (!notify) return { emailed: false, silent: true };
  // Aviso por email (função no Vercel). Se falhar, a decisão já ficou guardada.
  try {
    const s = await session();
    const r = await fetch("/api/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.access_token}` },
      body: JSON.stringify({ id, decision, note: note || "" }),
    });
    const j = await r.json().catch(() => ({}));
    return { emailed: r.ok && j.sent === true, emailError: j.error || (r.ok ? "" : `HTTP ${r.status}`) };
  } catch (e) {
    return { emailed: false, emailError: e.message };
  }
}
// O Supabase não dá erro quando a regra de segurança bloqueia um apagar: devolve zero linhas. Tratamos isso como erro.
async function removeRow(table, col, val) {
  const rows = ok(await sb.from(table).delete().eq(col, val).select());
  if (!rows || !rows.length) throw new Error("Não foi possível apagar (sem permissão ou já não existe). Se é a primeira vez, corre o SQL de atualização no Supabase.");
}
export const deleteCommunity = (id) => removeRow("community_venues", "id", id);
export const deleteOverride = (venueId) => removeRow("venue_overrides", "venue_id", venueId);
export const deleteSubmission = (id) => removeRow("submissions", "id", id);
export async function clearReviewed() {
  const rows = ok(await sb.from("submissions").delete().neq("status", "pending").select("id"));
  return (rows || []).length;
}
export async function hideVenue(v) {
  if (Array.isArray(v.sources) && v.sources.includes("comunidade") && v.sources.length === 1) {
    try { await deleteCommunity(v.id); } catch { /* já não estava na tabela: basta escondê-lo */ }
  }
  ok(await sb.from("venue_overrides").upsert({ venue_id: v.id, data: { hidden: true, name: v.name } }));
}

/* ---------- morada -> coordenadas (Nominatim, só quando alguém submete) ---------- */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const nom = async (params) => {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&${params}`, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error("Serviço de moradas indisponível.");
  return r.json();
};
const inPT = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && lat > 29 && lat < 42.5 && lon > -31.5 && lon < -6;
// Centro do código postal (base oficial de códigos postais, geoapi.pt). Devolve {lat, lon} ou null.
async function postalCentre(pc) {
  try {
    const r = await fetch(`https://json.geoapi.pt/cp/${pc}`, { headers: { Accept: "application/json" } });
    if (!r.ok) return null;
    const j = await r.json();
    const cands = [j.centro, ...(Array.isArray(j.pontos) ? j.pontos : [])].filter((x) => Array.isArray(x) && x.length >= 2);
    for (const [x, y] of cands) {
      const a = Number(x), b = Number(y);
      if (inPT(a, b)) return { lat: a, lon: b };
      if (inPT(b, a)) return { lat: b, lon: a };
    }
  } catch { /* sem rede ou bloqueado: usa o plano B */ }
  return null;
}
const samePostal = (h, pc) => { const p = String((h.address && h.address.postcode) || ""); return !p || p.slice(0, 4) === pc.slice(0, 4); };
// Morada + código postal (obrigatório). O código postal decide a zona; a rua procura-se só nela. Nunca grava um ponto fora dessa zona.
export async function geocode(address, postal, city = "") {
  const pc = String(postal || "").trim();
  if (!/^\d{4}-\d{3}$/.test(pc)) throw new Error("O código postal é obrigatório, no formato 0000-000.");
  let c = await postalCentre(pc);
  if (!c) {
    // Plano B: Nominatim, mas só aceita resultados com o mesmo código postal (4 primeiros dígitos).
    const hits = [
      ...(await nom(`limit=10&countrycodes=pt&postalcode=${encodeURIComponent(pc)}`)),
    ].filter((h) => h.address && h.address.postcode && samePostal(h, pc));
    if (!hits.length && address) {
      await wait(1100);
      hits.push(...(await nom(`limit=10&countrycodes=pt&q=${encodeURIComponent(`${address} ${pc} ${city}`)}`)).filter((h) => h.address && h.address.postcode && samePostal(h, pc)));
    }
    if (!hits.length) throw new Error("Não encontrei esse código postal. Confirma-o (0000-000) e a cidade.");
    c = { lat: Number(hits[0].lat), lon: Number(hits[0].lon) };
  }
  let p = c;
  if (address) {
    await wait(1100);
    const d = 0.012; // ~1,3 km à volta do centro do código postal
    const vb = `${c.lon - d},${c.lat + d},${c.lon + d},${c.lat - d}`;
    try {
      const hit = (await nom(`limit=5&countrycodes=pt&bounded=1&viewbox=${vb}&q=${encodeURIComponent(address)}`)).find((h) => samePostal(h, pc));
      if (hit) p = { lat: Number(hit.lat), lon: Number(hit.lon) };
    } catch { /* fica no centro do código postal */ }
  }
  return { lat: p.lat, lon: p.lon, country: "PT" };
}
