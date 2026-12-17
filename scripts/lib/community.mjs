// Sugestões da comunidade: Issues do GitHub com as etiquetas "sugestao" e "aprovada".
// Só entram as que tu aprovares (pondo a etiqueta "aprovada"). Tudo o que vem do formulário é tratado como texto não fiável.
import { venueFromEntry } from "./curated.mjs";
import { geocode } from "./geocode.mjs";

const API = process.env.GITHUB_API_URL || "https://api.github.com";

export function parseIssueBody(body) {
  const out = {};
  const parts = String(body || "").split(/^### +/m).slice(1);
  for (const p of parts) {
    const nl = p.indexOf("\n");
    const key = p.slice(0, nl).trim().toLowerCase();
    const val = p.slice(nl + 1).trim();
    out[key] = /^_no response_$/i.test(val) ? "" : val;
  }
  return out;
}

const KIND_MAP = { "sala de concertos": "music_venue", "clube noturno": "nightclub", bar: "bar", pub: "pub" };

export function entryFromIssue(issue) {
  const f = parseIssueBody(issue.body);
  const name = (f["nome do espaço"] || "").split("\n")[0].trim();
  if (!name) return null;
  return {
    name,
    city: (f["cidade"] || "").split("\n")[0].trim(),
    country: ((f["país (código de 2 letras)"] || "PT").split("\n")[0].trim().slice(0, 2)) || "PT",
    address: (f["morada"] || "").split("\n")[0].trim(),
    kind: KIND_MAP[(f["tipo"] || "").trim().toLowerCase()] || "bar",
    genres: (f["géneros"] || "").split(/[,\n]/).map((g) => g.trim().toLowerCase()).filter(Boolean),
    website: f["site"] || "",
    instagram: f["instagram"] || "",
    facebook: f["facebook"] || "",
    note: "Sugerido pela comunidade",
    confidence: "medium",
    verified: false,
  };
}

export async function loadCommunity(repo, geoCache) {
  if (!repo) return [];
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "underground-map" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  let issues = [];
  try {
    const res = await fetch(`${API}/repos/${repo}/issues?labels=sugestao,aprovada&state=all&per_page=100`, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    issues = (await res.json()).filter((i) => !i.pull_request);
  } catch (e) {
    console.warn("Comunidade: não foi possível ler as sugestões:", String(e.message || e));
    return [];
  }
  const out = [];
  for (const issue of issues) {
    const e = entryFromIssue(issue);
    if (!e) continue;
    const v = venueFromEntry(e, { prefix: "s", extraSource: "comunidade" });
    const g = await geocode([v.address, v.city, v.country].filter(Boolean).join(", "), v.country, geoCache);
    if (!g) {
      console.warn("Comunidade: sem coordenadas, ignorado:", v.name);
      continue;
    }
    v.lat = Math.round(g.lat * 1e6) / 1e6;
    v.lon = Math.round(g.lon * 1e6) / 1e6;
    v.sugestao = issue.html_url && /^https:\/\/github\.com\//.test(issue.html_url) ? issue.html_url : "";
    out.push(v);
  }
  console.log(`Comunidade: ${out.length} sugestões aprovadas`);
  return out;
}
