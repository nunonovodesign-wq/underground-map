// IA a ler o que cada espaço diz de si próprio (site, eventos, agenda) e a decidir se é alternativo, mainstream ou outra coisa.
// Gratuito: usa o GitHub Models com o token do próprio workflow (precisa de "models: read"), ou qualquer servidor compatível
// com a API da OpenAI (por exemplo um Ollama local) através de LLM_URL.
// A IA é uma testemunha, não o juiz: só conta se citar uma frase que exista mesmo no texto, e os números das estrelas
// continuam a vir dos sinais. Se falhar, a varredura segue sem ela.
import { createHash } from "node:crypto";
import { execSync, spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { GENRES, fold, rate } from "../../js/classify.mjs";

const VERSION = 1;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GENRE_KEYS = Object.keys(GENRES);
const TIPOS = ["alternativo", "mainstream", "outro"];

const SYSTEM = `És um especialista em cultura musical e vida noturna em Portugal.
Ajudas um mapa que promove a música alternativa e underground: rock, punk, metal, hardcore, indie, jazz, blues, folk, eletrónica de culto, música experimental, bandas ao vivo, cenas de nicho.
Recebes o texto que um espaço (bar, clube, sala) publica sobre si. Decide o que ele é, usando APENAS esse texto.
Tipos:
- "alternativo": a programação ou identidade é alternativa ou underground (bandas ao vivo de rock, metal, punk, indie, jazz, blues, noites temáticas de nicho).
- "mainstream": música comercial para as massas (pop de rádio, reggaeton, sertanejo, funk comercial, pimba, house comercial, karaoke, bar de desporto, discoteca generalista).
- "outro": restaurante, café, wine bar, hotel, loja ou instituição sem programação musical alternativa, ou texto que não diz nada de música.
Se o texto não der prova clara, escolhe "outro". Não adivinhes.
Responde só com JSON: {"tipo":"alternativo|mainstream|outro","generos":[...],"ao_vivo":true|false,"evidencia":"frase copiada tal e qual do texto que justifica"}.
"generos" só pode usar: ${GENRE_KEYS.join(", ")}. "evidencia" tem de ser uma citação literal do texto (até 120 caracteres); se não houver, usa "".`;

const norm = (s) => fold(String(s || "")).replace(/\s+/g, " ").trim();

function buildInput(v, webText) {
  const parts = [];
  if (webText) parts.push(`Site: ${webText}`);
  const t = v._titles;
  if (t && t.length) parts.push(`Eventos recentes: ${t.slice(0, 8).join(" | ")}`);
  if (v.description) parts.push(`Descrição: ${v.description}`);
  const body = parts.join("\n").slice(0, 1800);
  // Só vale a pena perguntar se há texto a sério além do nome.
  if (body.length < 60) return null;
  return { text: body, prompt: `Espaço: ${v.name} (${v.city || "Portugal"}, ${v.kind})\n${body}` };
}

export function parseAnswer(raw, text) {
  let j;
  try {
    j = JSON.parse(String(raw).replace(/^```(?:json)?|```$/gm, "").trim());
  } catch {
    const m = String(raw).match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { j = JSON.parse(m[0]); } catch { return null; }
  }
  if (!TIPOS.includes(j.tipo)) return null;
  const ev = norm(j.evidencia);
  const proven = ev.length >= 8 && norm(text).includes(ev);
  // Sem prova no texto, uma resposta "alternativo" não conta (evita invenções). "outro" e "mainstream" pedem a mesma prova.
  if (!proven) return { ok: false };
  const generos = (Array.isArray(j.generos) ? j.generos : []).filter((g) => GENRE_KEYS.includes(g));
  return { ok: true, tipo: j.tipo, generos, ao_vivo: j.ao_vivo === true, evidencia: String(j.evidencia).slice(0, 120) };
}

async function ask(cfg, prompt, withFormat = true) {
  const res = await fetch(cfg.url, {
    signal: AbortSignal.timeout(45000),
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}),
    },
    body: JSON.stringify({ model: cfg.model, temperature: 0, max_tokens: 220, ...(withFormat ? { response_format: { type: "json_object" } } : {}), messages: [{ role: "system", content: SYSTEM }, { role: "user", content: prompt }] }),
  });
  if (res.status === 429) throw Object.assign(new Error("limite"), { limit: true });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${body.slice(0, 160).replace(/\s+/g, " ")}`);
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    // Resposta que não é JSON (já vimos "OK"): mostra o início para diagnosticar e tenta uma vez sem o formato forçado.
    if (withFormat) return ask(cfg, prompt, false);
    throw new Error(`resposta inesperada (HTTP ${res.status}, ${res.headers.get("content-type") || "?"}): ${body.slice(0, 160).replace(/\s+/g, " ")}`);
  }
  return data.choices?.[0]?.message?.content || "";
}

// Plano B sem contas: instala o Ollama dentro da própria corrida e usa um modelo pequeno (corre no CPU do runner).
async function bootstrapLocal() {
  const base = "http://127.0.0.1:11434";
  const up = async () => { try { return (await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; } };
  const model = process.env.LOCAL_MODEL || "qwen2.5:1.5b";
  try {
    if (!(await up())) {
      let have = true;
      try { execSync("ollama --version", { stdio: "ignore" }); } catch { have = false; }
      if (!have) {
        console.log("IA: a instalar o Ollama no runner...");
        execSync("curl -fsSL https://ollama.com/install.sh | sh", { stdio: "ignore", timeout: 240000 });
      }
      const child = spawn("ollama", ["serve"], { detached: true, stdio: "ignore" });
      child.unref();
      for (let i = 0; i < 30 && !(await up()); i++) await sleep(2000);
      if (!(await up())) throw new Error("o servidor local não arrancou");
    }
    console.log(`IA: a descarregar o modelo ${model}...`);
    execSync(`ollama pull ${model}`, { stdio: "ignore", timeout: 420000 });
    console.log(`IA: modelo local ${model} pronto`);
    return { url: `${base}/v1/chat/completions`, token: "", model, local: true };
  } catch (e) {
    console.log("IA: plano B local falhou:", String(e.message).slice(0, 160));
    return null;
  }
}

export async function classifyWithAI(venues, webCache, keyOf, { file = "data/llm-cache.json" } = {}) {
  const cfg = process.env.LLM_URL
    ? { url: `${process.env.LLM_URL.replace(/\/$/, "")}/chat/completions`, token: process.env.LLM_TOKEN || "", model: process.env.LLM_MODEL || "qwen2.5:3b" }
    : process.env.GITHUB_TOKEN && !process.env.SKIP_LLM
      ? { url: "https://models.github.ai/inference/chat/completions", token: process.env.GITHUB_TOKEN, model: process.env.LLM_MODEL || "openai/gpt-4.1-mini" }
      : null;
  if (!cfg || process.env.SKIP_LLM) {
    console.log("IA: desligada (sem token ou SKIP_LLM)");
    return { decided: new Map() };
  }
  // Sonda: testa vários serviços/modelos e fica com o primeiro que responde bem (um só run chega para descobrir).
  if (!process.env.LLM_URL) {
    const urls = ["https://models.github.ai/inference/chat/completions", "https://models.inference.ai.azure.com/chat/completions"];
    const models = process.env.LLM_MODEL ? [process.env.LLM_MODEL] : ["openai/gpt-4.1-mini", "openai/gpt-4o-mini", "meta/Llama-3.3-70B-Instruct", "openai/gpt-4.1-nano"];
    let found = null;
    outer: for (const url of urls) for (const m of models) {
      const model = url.includes("azure") ? m.replace(/^[^/]+\//, "") : m;
      try {
        const r = await ask({ ...cfg, url, model }, 'Responde só com este JSON: {"tipo":"outro","generos":[],"ao_vivo":false,"evidencia":"teste de ligação"}');
        if (r && /\{/.test(r)) { found = { ...cfg, url, model }; console.log(`IA: sonda OK com ${model} em ${new URL(url).host}`); break outer; }
        console.log(`IA: sonda sem JSON com ${model} em ${new URL(url).host}: ${String(r).slice(0, 80)}`);
      } catch (e) {
        console.log(`IA: sonda falhou com ${model} em ${new URL(url).host}: ${String(e.message).slice(0, 140)}`);
        if (e.limit) break outer;
      }
    }
    if (!found) {
      console.log("IA: o serviço do GitHub não respondeu; plano B local");
      found = await bootstrapLocal();
      if (found) {
        try {
          const r = await ask(found, 'Responde só com este JSON: {"tipo":"outro","generos":[],"ao_vivo":false,"evidencia":"teste de ligação"}');
          if (!/\{/.test(r)) { console.log("IA: o modelo local não respondeu em JSON:", String(r).slice(0, 80)); found = null; }
        } catch (e) { console.log("IA: teste do modelo local falhou:", String(e.message).slice(0, 140)); found = null; }
      }
    }
    if (!found) { console.log("IA: nenhum serviço respondeu; segue sem IA"); return { decided: new Map() }; }
    Object.assign(cfg, found);
  }
  let cache = {};
  try { cache = JSON.parse(await readFile(file, "utf8")); } catch {}
  const budget = Number(process.env.LLM_MAX ?? (cfg.local ? 400 : 140));
  const deadline = Date.now() + Number(process.env.LLM_BUDGET_MIN ?? (cfg.local ? 14 : 30)) * 60000;
  const delay = Number(process.env.LLM_DELAY_MS ?? (cfg.local ? 0 : 4300)); // ~14 pedidos por minuto, dentro do limite gratuito
  const stats = { cache: 0, asked: 0, rejected: 0, failed: 0, semTexto: 0, tipos: { alternativo: 0, mainstream: 0, outro: 0 } };
  const todo = [];
  for (const v of venues) {
    const web = v.website ? webCache[keyOf(v.website)] : null;
    const input = buildInput(v, web?.ok ? web.text : "");
    if (!input) { stats.semTexto++; continue; }
    const key = createHash("sha1").update(`${VERSION}|${cfg.model}|${input.prompt}`).digest("hex").slice(0, 20);
    todo.push({ v, input, key });
  }
  let stop = false;
  for (const t of todo) {
    let ans = cache[t.key];
    if (ans) stats.cache++;
    else {
      if (stop || stats.asked >= budget || Date.now() > deadline) continue;
      stats.asked++;
      try {
        ans = parseAnswer(await ask(cfg, t.input.prompt), t.input.text) || { ok: false };
        cache[t.key] = ans;
        await sleep(delay);
      } catch (e) {
        stats.failed++;
        if (e.limit || stats.failed >= 5) { stop = true; console.warn("IA: a parar (limite do serviço ou erros seguidos):", String(e.message).slice(0, 120)); }
        continue;
      }
    }
    t.ans = ans;
  }
  const decided = new Map();
  for (const t of todo) {
    const a = t.ans;
    if (!a) continue;
    if (!a.ok) { stats.rejected++; continue; }
    stats.tipos[a.tipo]++;
    const v = t.v;
    const add = (s) => { if (!v.signals.includes(s)) v.signals.push(s); };
    if (a.tipo === "alternativo") {
      add("ia_alternativo");
      if (a.ao_vivo) add("ia_ao_vivo");
      v.genres = [...new Set([...(v.genres || []), ...a.generos])];
    } else if (v.sources.includes("fsq") || v.signals.includes("genero_etiquetas") || v.signals.includes("sala_de_concertos")) {
      // Duas testemunhas independentes (categoria do Foursquare, etiquetas do OSM) valem mais do que um modelo pequeno que leu pouco texto: não trava.
      stats.disagree = (stats.disagree || 0) + 1;
      (stats.disagreeNames ||= []).push(v.name);
      continue;
    } else {
      add("nao_alternativo");
      if (a.tipo === "mainstream") v.mainstream = true;
    }
    if (!v.sources.includes("ia")) v.sources.push("ia");
    decided.set(v.id, a.tipo);
    rate(v);
  }
  await writeFile(file, JSON.stringify(cache) + "\n");
  console.log(`IA: ${todo.length} espaços com texto (${stats.semTexto} sem texto), ${stats.cache} já em cache, ${stats.asked} perguntas novas, ${stats.rejected} sem prova no texto (ignoradas), ${stats.failed} falhas; alternativo ${stats.tipos.alternativo}, mainstream ${stats.tipos.mainstream}, outro ${stats.tipos.outro} [modelo ${cfg.model}]`);
  if (stats.disagree) console.log(`IA discordou de outras fontes em ${stats.disagree} espaços (mantidos pelas fontes): ${stats.disagreeNames.slice(0, 12).join(", ")}`);
  return { decided };
}
