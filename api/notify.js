// Função do Vercel: envia o email de "aceite" ou "recusada" ao autor da sugestão.
// Só um administrador autenticado pode chamá-la. Lê tudo da base de dados com o token do próprio administrador.
import nodemailer from "nodemailer";

const { SUPABASE_URL, SUPABASE_ANON_KEY, GMAIL_USER, GMAIL_APP_PASSWORD, SITE_NAME = "Underground Map", SITE_URL = "" } = process.env;

async function sb(path, token, init = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!r.ok) throw new Error(`Supabase ${r.status}`);
  return r.json();
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido" });
  try {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !GMAIL_USER || !GMAIL_APP_PASSWORD) throw new Error("Variáveis de ambiente em falta no Vercel");
    const token = (req.headers.authorization || "").replace(/^Bearer /i, "");
    const { id, decision, note } = req.body || {};
    if (!token || !/^[0-9a-f-]{36}$/i.test(String(id)) || !["approved", "rejected"].includes(decision)) return res.status(400).json({ error: "Pedido inválido" });

    const admin = await sb("rpc/is_admin", token, { method: "POST", body: "{}" });
    if (admin !== true) return res.status(403).json({ error: "Sem permissão" });

    const [sub] = await sb(`submissions?id=eq.${id}&select=email,data,status,admin_note`, token);
    if (!sub || sub.status !== decision) return res.status(409).json({ error: "Estado da sugestão não corresponde" });

    const name = String((sub.data && sub.data.name) || "o teu espaço").slice(0, 120);
    const motivo = String(sub.admin_note || note || "").slice(0, 400);
    const link = SITE_URL ? `\n\n${SITE_URL}` : "";
    const subject = decision === "approved" ? `${SITE_NAME}: a tua sugestão foi aceite` : `${SITE_NAME}: precisamos que reveja a tua sugestão`;
    const text = decision === "approved"
      ? `Olá!\n\nBoas notícias: "${name}" foi aceite e já aparece no mapa.${link}\n\nObrigado por contribuíres.`
      : `Olá!\n\nNão foi possível aceitar "${name}" tal como foi enviado.${motivo ? `\n\nMotivo: ${motivo}` : ""}\n\nPor favor revê as informações e volta a submeter (em "As minhas sugestões" podes abrir a sugestão e corrigi-la).${link}\n\nObrigado!`;

    const mail = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD } });
    await mail.sendMail({ from: `"${SITE_NAME}" <${GMAIL_USER}>`, to: sub.email, subject, text });
    return res.status(200).json({ sent: true });
  } catch (e) {
    console.error("notify:", e.message);
    return res.status(500).json({ sent: false, error: String(e.message).slice(0, 120) });
  }
}
