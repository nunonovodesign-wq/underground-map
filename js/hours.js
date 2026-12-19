// Aberto ou fechado agora, a partir do horário (formato do OpenStreetMap, também aceita "Qua-Sáb 22h-04h").
// Devolve null quando não há horário ou não o conseguimos ler.

// Dias da semana escritos em português, inglês, espanhol, francês, alemão ou italiano (sem acentos, em minúsculas).
const DAY = { mo: 0, tu: 1, we: 2, th: 3, fr: 4, sa: 5, su: 6, seg: 0, ter: 1, qua: 2, qui: 3, sex: 4, sab: 5, dom: 6,
  segunda: 0, terca: 1, quarta: 2, quinta: 3, sexta: 4, sabado: 5, domingo: 6, mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6,
  lun: 0, mar: 1, mie: 2, jue: 3, vie: 4, mer: 2, jeu: 3, ven: 4, sam: 5, dim: 6, di: 1, mi: 2, do: 3, so: 6, gio: 3 };
const ALL = [0, 1, 2, 3, 4, 5, 6];
const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const cache = new Map();

function parseDays(txt) {
  txt = txt.trim();
  if (!txt || /^(todos os dias|diariamente|every ?day|daily)$/.test(txt)) return ALL;
  const out = new Set();
  for (let part of txt.split(",")) {
    part = part.trim();
    if (!part || part === "ph" || part === "sh") continue; // feriados: ignorados
    const m = part.match(/^([a-z]+)\s*-\s*([a-z]+)$/);
    if (m) {
      if (!(m[1] in DAY) || !(m[2] in DAY)) return null;
      for (let d = DAY[m[1]]; ; d = (d + 1) % 7) { out.add(d); if (d === DAY[m[2]]) break; }
    } else if (part in DAY) out.add(DAY[part]);
    else return null;
  }
  return [...out];
}

function parseTimes(txt) {
  if (/^(off|closed|fechado|encerrado)$/.test(txt)) return [];
  const out = [];
  for (const part of txt.split(",")) {
    const m = part.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const s = +m[1] * 60 + +m[2];
    let e = +m[3] * 60 + +m[4];
    if (+m[1] > 24 || +m[3] > 24 || +m[2] > 59 || +m[4] > 59) return null;
    if (e <= s) e += 1440; // passa da meia-noite
    out.push([s, e]);
  }
  return out;
}

// Semana: para cada dia, lista de [início, fim] em minutos (fim pode passar de 1440).
export function parseHours(raw) {
  const key = String(raw || "");
  if (cache.has(key)) return cache.get(key);
  let res = null;
  try { res = parseUncached(key); } catch { res = null; }
  cache.set(key, res);
  return res;
}
function parseUncached(raw) {
  let s = fold(raw).replace(/[–—]/g, "-").replace(/\n/g, ";").replace(/([a-z])\./g, "$1").trim();
  if (!s) return null;
  if (/\b(week|sunrise|sunset|easter)\b|[\[\]"+]/.test(s)) return null; // datas, semanas, "18:00+" e afins: não lemos (os meses caem em "dia desconhecido")
  if (s === "24/7") return ALL.map(() => [[0, 1440]]);
  s = s.replace(/(\d{1,2})h(\d{2})?/g, (_m, h, m) => `${h}:${m || "00"}`).replace(/\s+(?:as|ate|a|to|bis|al|au|until|till)\s+(?=\d)/g, "-");
  const week = ALL.map(() => []);
  let any = false;
  for (let rule of s.split(";")) {
    rule = rule.trim();
    if (!rule) continue;
    if (/^(ph|sh)\b/.test(rule)) continue;
    const i = rule.search(/\d|\b(off|closed|fechado|encerrado)\b/);
    if (i < 0) return null;
    let daysTxt = rule.slice(0, i).trim().replace(/\s+(?:a|ate|to|bis|al|au)\s+/g, "-").replace(/\s+(?:e|and|y|et|und)\s+/g, ",").replace(/\s*-\s*/g, "-").replace(/\s*,\s*/g, ",");
    const timesTxt = rule.slice(i).trim().replace(/\s*-\s*/g, "-");
    const days = parseDays(daysTxt);
    const times = parseTimes(timesTxt);
    if (!days || !times) return null;
    for (const d of days) week[d] = times;
    any = true;
  }
  return any ? week : null;
}

const hhmm = (m) => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export function localNow(tz, date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t).value;
  const dow = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[get("weekday")];
  return { dow, min: (+get("hour") % 24) * 60 + +get("minute") };
}

export function tzFor(v) {
  const c = (v && v.country) || "PT";
  if (c === "PT") return v && v.lon < -24 ? "Atlantic/Azores" : "Europe/Lisbon";
  return { ES: "Europe/Madrid", FR: "Europe/Paris", DE: "Europe/Berlin", GB: "Europe/London" }[c] || "Europe/Lisbon";
}

// { open, code, time?, day? }. code: h24 | closesAt | midnight | opens | opensTomorrow | opensDay. Usa describe() para o texto.
export function openStatus(hours, { tz = "Europe/Lisbon", date = new Date() } = {}) {
  const week = parseHours(hours);
  if (!week) return null;
  const { dow, min } = localNow(tz, date);
  const prev = (dow + 6) % 7;
  const closing = (e) => (e % 1440 === 0 ? { open: true, code: "midnight" } : { open: true, code: "closesAt", time: hhmm(e) });
  if (week.every((d) => d.length === 1 && d[0][0] === 0 && d[0][1] === 1440)) return { open: true, code: "h24" };
  for (const [, e] of week[prev]) if (e > 1440 && min < e - 1440) return closing(e);
  for (const [s, e] of week[dow]) if (min >= s && min < e) return closing(e);
  for (let off = 0; off <= 7; off++) {
    const d = (dow + off) % 7;
    const next = [...week[d]].sort((a, b) => a[0] - b[0]).find(([s]) => off > 0 || s > min);
    if (next) return { open: false, code: off === 0 ? "opens" : off === 1 ? "opensTomorrow" : "opensDay", time: hhmm(next[0]), day: d };
  }
  return { open: false, code: "" };
}

// Texto na língua atual: describe(estado, tr) com tr = função de tradução (chave, variáveis).
export function describe(st, tr) {
  if (!st || !st.code) return "";
  const days = tr("h.days").split(",");
  return tr("h." + st.code, { t: st.time, d: days[st.day] });
}
