// Função do Vercel: envia o email de "aceite" ou "recusada" ao autor da sugestão.
// Só um administrador autenticado pode chamá-la. Lê tudo da base de dados com o token do próprio administrador.
// GET /api/notify devolve um diagnóstico (sem segredos) para perceber o que falta configurar.

const env = (k) => String(process.env[k] || "").trim();
const SUPABASE_URL = env("SUPABASE_URL").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
const ANON = env("SUPABASE_ANON_KEY");
const GMAIL_USER = env("GMAIL_USER");
const GMAIL_PASS = env("GMAIL_APP_PASSWORD").replace(/\s+/g, ""); // a palavra-passe de app é mostrada com espaços
const SITE_NAME = env("SITE_NAME") || "Underground Map";
const SITE_URL = env("SITE_URL");

class Step extends Error {
  constructor(step, msg) { super(`${step}: ${msg}`); this.step = step; }
}

async function sb(step, path, token, init = {}) {
  let r;
  try {
    r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      ...init,
      headers: { apikey: ANON, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) },
    });
  } catch (e) {
    throw new Step(step, `não consegui contactar o Supabase (${e.message})`);
  }
  if (!r.ok) throw new Step(step, `Supabase respondeu ${r.status}`);
  return r.json();
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    let nodemailerOk = true;
    try { await import("nodemailer"); } catch { nodemailerOk = false; }
    return res.status(200).json({
      SUPABASE_URL: !!SUPABASE_URL, SUPABASE_ANON_KEY: !!ANON, GMAIL_USER: !!GMAIL_USER, GMAIL_APP_PASSWORD_len: GMAIL_PASS.length,
      SITE_URL: !!SITE_URL, nodemailer_instalado: nodemailerOk, node: process.version,
    });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });
  try {
    const missing = [["SUPABASE_URL", SUPABASE_URL], ["SUPABASE_ANON_KEY", ANON], ["GMAIL_USER", GMAIL_USER], ["GMAIL_APP_PASSWORD", GMAIL_PASS]].filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) throw new Step("config", `faltam variáveis no Vercel: ${missing.join(", ")}`);
    const token = (req.headers.authorization || "").replace(/^Bearer /i, "");
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const { id, decision, note } = body;
    if (!token || !/^[0-9a-f-]{36}$/i.test(String(id)) || !["approved", "rejected"].includes(decision)) return res.status(400).json({ sent: false, error: "Pedido inválido" });

    const admin = await sb("admin", "rpc/is_admin", token, { method: "POST", body: "{}" });
    if (admin !== true) return res.status(403).json({ sent: false, error: "Sem permissão" });

    const [sub] = await sb("sugestao", `submissions?id=eq.${id}&select=email,data,status,admin_note`, token);
    if (!sub || sub.status !== decision) return res.status(409).json({ sent: false, error: "Estado da sugestão não corresponde" });

    const name = String((sub.data && sub.data.name) || "o teu espaço").slice(0, 120);
    const motivo = String(sub.admin_note || note || "").slice(0, 400);
    const link = SITE_URL ? `\n\n${SITE_URL}` : "";
    const subject = decision === "approved" ? `${SITE_NAME}: a tua sugestão foi aceite` : `${SITE_NAME}: precisamos que reveja a tua sugestão`;
    const text = decision === "approved"
      ? `Olá!\n\nBoas notícias: "${name}" foi aceite e já aparece no mapa.${link}\n\nObrigado por contribuíres.`
      : `Olá!\n\nNão foi possível aceitar "${name}" tal como foi enviado.${motivo ? `\n\nMotivo: ${motivo}` : ""}\n\nPor favor revê as informações e volta a submeter (em "As minhas sugestões" podes abrir a sugestão e corrigi-la).${link}\n\nObrigado!`;

    let nodemailer;
    try { nodemailer = (await import("nodemailer")).default; } catch { throw new Step("nodemailer", "pacote não instalado (confirma que o package.json no GitHub tem nodemailer em dependencies)"); }
    try {
      const mail = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: GMAIL_USER, pass: GMAIL_PASS } });
      await mail.sendMail({ from: `"${SITE_NAME}" <${GMAIL_USER}>`, to: sub.email, subject, text });
    } catch (e) {
      throw new Step("gmail", String(e.responseCode ? `${e.responseCode} ${e.response || ""}` : e.message).slice(0, 160));
    }
    return res.status(200).json({ sent: true });
  } catch (e) {
    console.error("notify:", e.message);
    return res.status(500).json({ sent: false, error: String(e.message).slice(0, 200) });
  }
}
