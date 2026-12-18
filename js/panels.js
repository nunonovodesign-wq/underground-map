// Janelas: entrar/registar, sugerir espaço, minhas sugestões e painel de administração.
import { GENRES, KIND_LABEL, safeUrl } from "./classify.mjs";
import * as B from "./backend.js";
import { PALETTES, DEFAULT_SITE, applyTheme, safeLogo } from "./theme.js";

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}

const ctx = { site: null, setSite: () => {}, onDataChanged: () => {}, getVenue: () => null, onAuth: () => {}, me: null };
const FIELD_LABEL = { name: "Nome", kind: "Tipo", city: "Cidade", address: "Morada", hours: "Horário", website: "Site", instagram: "Instagram", facebook: "Facebook", genres: "Géneros", note: "Nota" };

/* ---------- modal ---------- */
let current = null;
function openModal(title, content, { wide = false } = {}) {
  closeModal();
  const back = h("div", { class: "modal-back", onmousedown: (e) => { if (e.target === back) closeModal(); } });
  const box = h("div", { class: "modal glass" + (wide ? " wide" : ""), role: "dialog", "aria-modal": "true", "aria-label": title },
    h("button", { type: "button", class: "close", "aria-label": "Fechar", onclick: closeModal }, "×"),
    h("h3", {}, title), content);
  back.append(box);
  document.body.append(back);
  current = back;
  const first = box.querySelector("input,select,textarea,button:not(.close)");
  if (first) first.focus();
  return box;
}
function closeModal() {
  if (current) current.remove();
  current = null;
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

const msgBox = () => h("p", { class: "msg", role: "status" });
function say(el, text, kind = "err") {
  el.textContent = text;
  el.className = "msg " + kind;
}
function errText(e) {
  const m = String((e && e.message) || e);
  if (/Invalid login/i.test(m)) return "Email ou palavra-passe errados.";
  if (/already registered|already been registered/i.test(m)) return "Este email já está registado. Usa “Entrar”.";
  if (/expired|invalid/i.test(m) && /token|otp|code/i.test(m)) return "Código inválido ou expirado. Pede um novo.";
  if (/at least|weak|short/i.test(m)) return "A palavra-passe precisa de pelo menos 8 caracteres.";
  if (/rate limit|too many|seconds/i.test(m)) return "Demasiados pedidos. Espera um minuto e tenta outra vez.";
  if (/row-level security|permission/i.test(m)) return "Sem permissão para esta ação.";
  return m;
}
function field(label, input, hint) {
  return h("label", { class: "f" }, h("span", {}, label), input, hint ? h("small", {}, hint) : null);
}

/* ---------- entrar / registar ---------- */
export function openAuth(then) {
  const msg = msgBox();
  let tab = "in";
  let pending = null; // { email } à espera do código
  const body = h("div", {});
  const box = openModal("Entrar", body);
  const title = box.querySelector("h3");

  function render() {
    body.replaceChildren();
    msg.textContent = "";
    if (pending) return renderCode();
    title.textContent = tab === "in" ? "Entrar" : "Criar conta";
    const tabs = h("div", { class: "seg block" },
      h("button", { type: "button", "aria-pressed": String(tab === "in"), onclick: () => { tab = "in"; render(); } }, "Entrar"),
      h("button", { type: "button", "aria-pressed": String(tab === "up"), onclick: () => { tab = "up"; render(); } }, "Registar"));
    const name = h("input", { type: "text", autocomplete: "name", maxlength: "60", required: true });
    const email = h("input", { type: "email", autocomplete: "email", required: true });
    const pass = h("input", { type: "password", autocomplete: tab === "in" ? "current-password" : "new-password", minlength: "8", required: true });
    const go = h("button", { type: "submit", class: "btn" }, tab === "in" ? "Entrar" : "Criar conta");
    const form = h("form", { onsubmit: async (e) => {
      e.preventDefault();
      go.disabled = true;
      try {
        if (tab === "in") {
          try {
            await B.signIn(email.value.trim(), pass.value);
          } catch (err) {
            if (/not confirmed/i.test(String(err.message))) {
              await B.resend(email.value.trim());
              pending = { email: email.value.trim() };
              return render();
            }
            throw err;
          }
          closeModal();
          then && then();
        } else {
          if (pass.value.length < 8) throw new Error("A palavra-passe precisa de pelo menos 8 caracteres.");
          const r = await B.signUp(name.value.trim(), email.value.trim(), pass.value);
          if (r.done) { closeModal(); then && then(); return; }
          pending = { email: email.value.trim() };
          render();
        }
      } catch (err) {
        say(msg, errText(err));
      } finally {
        go.disabled = false;
      }
    } },
      tab === "up" ? field("Nome", name) : null,
      field("Email", email),
      field("Palavra-passe", pass, tab === "up" ? "Mínimo 8 caracteres." : null),
      msg, go);
    body.append(tabs, form);
    if (tab === "up") body.append(h("p", { class: "hint" }, "Vamos enviar-te um código por email para confirmar a conta."));
  }

  function renderCode() {
    title.textContent = "Confirma o teu email";
    const code = h("input", { type: "text", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "10", class: "code", required: true });
    const go = h("button", { type: "submit", class: "btn" }, "Confirmar");
    const resend = h("button", { type: "button", class: "link", onclick: async () => {
      try { await B.resend(pending.email); say(msg, "Código enviado outra vez.", "ok"); } catch (e) { say(msg, errText(e)); }
    } }, "Reenviar código");
    body.append(
      h("p", {}, "Enviámos um código para ", h("b", {}, pending.email), ". Escreve-o aqui para concluir o registo."),
      h("form", { onsubmit: async (e) => {
        e.preventDefault();
        go.disabled = true;
        try { await B.verify(pending.email, code.value); closeModal(); then && then(); } catch (err) { say(msg, errText(err)); } finally { go.disabled = false; }
      } }, field("Código", code), msg, go),
      resend,
      h("button", { type: "button", class: "link", onclick: () => { pending = null; render(); } }, "Voltar"));
  }
  render();
}

/* ---------- sugerir espaço / alteração ---------- */
export function openSuggest({ venue = null, prefill = null } = {}) {
  const isEdit = !!venue;
  const base = venue || {};
  const pre = { ...base, ...(prefill || {}) };
  const msg = msgBox();
  const val = (k) => pre[k] || "";
  const name = h("input", { type: "text", maxlength: "120", required: true, value: val("name") });
  const kind = h("select", {}, ...Object.entries(KIND_LABEL).map(([k, l]) => h("option", { value: k }, l)));
  kind.value = pre.kind || "bar";
  const city = h("input", { type: "text", maxlength: "80", required: !isEdit, value: val("city") });
  const address = h("input", { type: "text", maxlength: "200", required: !isEdit, placeholder: "Rua, número, código postal", value: val("address") });
  const website = h("input", { type: "url", maxlength: "200", placeholder: "https://", value: val("website") });
  const instagram = h("input", { type: "text", maxlength: "200", placeholder: "@nome ou ligação", value: val("instagram") });
  const facebook = h("input", { type: "text", maxlength: "200", placeholder: "ligação da página", value: val("facebook") });
  const hours = h("input", { type: "text", maxlength: "200", placeholder: "Ex.: Qua–Sáb 22h–04h", value: val("hours") });
  const note = h("textarea", { rows: "3", maxlength: "500", placeholder: "Opcional: algo que ajude a validar (ex.: programação, ano de abertura)." }, val("note"));
  const chosen = new Set((pre.genres || []).filter((g) => GENRES[g]));
  const chips = h("div", { class: "chips" }, ...Object.entries(GENRES).map(([k, g]) => {
    const b = h("button", { type: "button", class: "chip", "aria-pressed": String(chosen.has(k)), onclick: () => {
      chosen.has(k) ? chosen.delete(k) : chosen.add(k);
      b.setAttribute("aria-pressed", String(chosen.has(k)));
    } }, g.label);
    return b;
  }));
  const go = h("button", { type: "submit", class: "btn" }, isEdit ? "Enviar alteração" : "Enviar sugestão");
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault();
    go.disabled = true;
    say(msg, "A procurar a morada…", "ok");
    try {
      const data = {
        name: name.value.trim(), kind: kind.value, city: city.value.trim(), address: address.value.trim(),
        genres: [...chosen], website: website.value.trim(), instagram: instagram.value.trim(), facebook: facebook.value.trim(),
        hours: hours.value.trim(), note: note.value.trim(),
      };
      if (website.value.trim() && !safeUrl(website.value.trim())) throw new Error("O site tem de começar por http:// ou https://");
      let payload = data;
      const addressChanged = !isEdit ? true : !!data.address && (data.address !== (base.address || "") || data.city !== (base.city || ""));
      if (addressChanged) {
        const g = await B.geocode(`${data.address}, ${data.city}`) || await B.geocode(data.address);
        if (!g) throw new Error("Não encontrei esta morada no mapa. Confirma a rua, o número e a cidade.");
        data.lat = g.lat; data.lon = g.lon; data.country = g.country || "PT";
      }
      if (isEdit) {
        // Só vai o que mudou, para o administrador ver a diferença.
        payload = {};
        for (const [k, v] of Object.entries(data)) {
          const old = k === "genres" ? (base.genres || []).slice().sort().join(",") : String(base[k] ?? "");
          const now = k === "genres" ? v.slice().sort().join(",") : String(v ?? "");
          if (k === "note" || k === "lat" || k === "lon" || k === "country" || old !== now) payload[k] = v;
        }
        if (Object.keys(payload).filter((k) => !["note", "lat", "lon", "country"].includes(k)).length === 0) throw new Error("Não alteraste nada.");
      }
      await B.submit(isEdit ? "edit" : "new", isEdit ? base.id : null, payload);
      closeModal();
      openModal("Recebido!", h("div", {},
        h("p", {}, "Obrigado! A tua ", isEdit ? "alteração" : "sugestão", " vai ser revista. Recebes um email com a decisão."),
        h("button", { type: "button", class: "btn", onclick: closeModal }, "Fechar")));
    } catch (err) {
      say(msg, errText(err));
      go.disabled = false;
    }
  } },
    isEdit ? h("p", { class: "hint" }, "Estás a sugerir uma alteração a ", h("b", {}, base.name), ". Só é publicada depois de aprovada.")
      : h("p", { class: "hint" }, "Indica a morada exata: é com ela que o espaço aparece no mapa. Só é publicado depois de aprovado."),
    field("Nome do espaço", name), h("div", { class: "row2" }, field("Tipo", kind), field("Cidade", city)),
    field("Morada exata", address), h("div", { class: "f" }, h("span", {}, "Géneros"), chips),
    field("Site", website), h("div", { class: "row2" }, field("Instagram", instagram), field("Facebook", facebook)),
    field("Horário", hours), field("Nota para o administrador", note), msg, go);
  openModal(isEdit ? "Sugerir alteração" : "Sugerir espaço", form);
}

// Entrada pública: pede login se for preciso e abre o formulário.
export async function suggest(venue = null) {
  if (!ctx.me) return openAuth(() => setTimeout(() => suggest(venue), 300));
  openSuggest({ venue });
}

/* ---------- as minhas sugestões ---------- */
const STATUS = { pending: "Em análise", approved: "Aceite", rejected: "Recusada" };
export async function openMine() {
  const list = h("div", { class: "list" }, h("p", { class: "hint" }, "A carregar…"));
  openModal("As minhas sugestões", list, { wide: true });
  try {
    const rows = await B.mySubmissions();
    list.replaceChildren(...(rows.length ? rows.map((s) => h("div", { class: "card" },
      h("div", { class: "card-h" }, h("b", {}, (s.data && s.data.name) || (ctx.getVenue(s.venue_id) || {}).name || "Espaço"),
        h("span", { class: "tag " + s.status }, STATUS[s.status] || s.status)),
      h("small", {}, (s.kind === "new" ? "Novo espaço" : "Alteração") + " · " + new Date(s.created_at).toLocaleDateString("pt-PT")),
      s.admin_note ? h("p", {}, "Mensagem do administrador: ", s.admin_note) : null,
      s.status === "rejected" ? h("button", { type: "button", class: "btn small", onclick: () => {
        const v = s.venue_id ? ctx.getVenue(s.venue_id) : null;
        openSuggest({ venue: v, prefill: s.data });
      } }, "Rever e voltar a submeter") : null)) : [h("p", { class: "hint" }, "Ainda não enviaste nenhuma sugestão.")]));
  } catch (e) {
    list.replaceChildren(h("p", { class: "msg err" }, errText(e)));
  }
}

/* ---------- administração ---------- */
export function openAdmin(tabName = "sug") {
  const draft = structuredClone(ctx.site);
  const body = h("div", {});
  const box = openModal("Painel de administração", body, { wide: true });
  const msg = msgBox();
  const TABS = [["sug", "Sugestões"], ["look", "Aspeto"], ["text", "Textos"], ["filt", "Filtros"], ["com", "Comunidade"]];
  let tab = tabName;

  const preview = () => { applyTheme(draft); ctx.preview && ctx.preview(draft); };
  async function save() {
    try {
      await B.saveSite(draft);
      ctx.setSite(draft);
      say(msg, "Guardado.", "ok");
    } catch (e) { say(msg, errText(e)); }
  }
  const saveBar = () => h("div", { class: "savebar" }, msg, h("button", { type: "button", class: "btn", onclick: save }, "Guardar"));

  function render() {
    body.replaceChildren(
      h("div", { class: "seg block tabs" }, ...TABS.map(([k, l]) => h("button", { type: "button", "aria-pressed": String(k === tab), onclick: () => { tab = k; render(); } }, l))),
      h("div", { class: "pane" }, ...[{ sug: tabSug, look: tabLook, text: tabText, filt: tabFilt, com: tabCom }[tab]()]));
  }

  /* --- sugestões --- */
  function tabSug() {
    const wrap = h("div", { class: "list" }, h("p", { class: "hint" }, "A carregar…"));
    (async () => {
      try {
        const [pend, done] = await Promise.all([B.pendingSubmissions(), B.reviewedSubmissions()]);
        wrap.replaceChildren(
          h("h4", {}, `Por rever (${pend.length})`),
          ...(pend.length ? pend.map(card) : [h("p", { class: "hint" }, "Nada por rever. 🎉")]),
          done.length ? h("h4", {}, "Revistas recentemente") : null,
          ...done.map((s) => h("div", { class: "card slim" }, h("b", {}, (s.data && s.data.name) || (ctx.getVenue(s.venue_id) || {}).name || "Espaço"),
            h("span", { class: "tag " + s.status }, STATUS[s.status]), h("small", {}, s.email))));
      } catch (e) { wrap.replaceChildren(h("p", { class: "msg err" }, errText(e))); }
    })();
    return [wrap];
  }
  function card(s) {
    const d = s.data || {};
    const cur = s.kind === "edit" ? ctx.getVenue(s.venue_id) : null;
    const rows = Object.entries(d).filter(([k]) => FIELD_LABEL[k] && d[k] !== "" && !(Array.isArray(d[k]) && !d[k].length)).map(([k, v]) => {
      const show = (x) => (k === "kind" ? KIND_LABEL[x] || x : Array.isArray(x) ? x.map((g) => (GENRES[g] ? GENRES[g].label : g)).join(", ") : String(x ?? ""));
      return h("tr", {}, h("th", {}, FIELD_LABEL[k]), h("td", {}, cur && k !== "note" ? h("span", {}, h("s", {}, show(cur[k]) || "—"), " → ", h("b", {}, show(v))) : show(v)));
    });
    const reason = h("textarea", { rows: "2", maxlength: "400", placeholder: "O que deve ser revisto? (vai por email)", hidden: true });
    const out = msgBox();
    const act = async (decision) => {
      if (decision === "rejected" && reason.hidden) { reason.hidden = false; reason.focus(); say(out, "Escreve o motivo e carrega outra vez em Recusar.", "ok"); return; }
      btns.forEach((b) => (b.disabled = true));
      try {
        const r = await B.review(s.id, decision, reason.value.trim());
        ctx.onDataChanged();
        say(out, r.emailed ? "Feito. Email enviado." : `Feito, mas o email não saiu${r.emailError ? " (" + r.emailError + ")" : ""}.`, r.emailed ? "ok" : "err");
        setTimeout(render, 1400);
      } catch (e) { say(out, errText(e)); btns.forEach((b) => (b.disabled = false)); }
    };
    const accept = h("button", { type: "button", class: "btn small", onclick: () => act("approved") }, "Aceitar");
    const refuse = h("button", { type: "button", class: "btn small ghost", onclick: () => act("rejected") }, "Recusar");
    const btns = [accept, refuse];
    const map = d.lat != null ? safeUrl(`https://www.openstreetmap.org/?mlat=${Number(d.lat)}&mlon=${Number(d.lon)}#map=18/${Number(d.lat)}/${Number(d.lon)}`) : "";
    return h("div", { class: "card" },
      h("div", { class: "card-h" }, h("b", {}, d.name || (cur && cur.name) || "Espaço"), h("span", { class: "tag pending" }, s.kind === "new" ? "Novo espaço" : "Alteração")),
      h("small", {}, `${s.email} · ${new Date(s.created_at).toLocaleDateString("pt-PT")}`),
      h("table", {}, ...rows),
      map ? h("a", { href: map, target: "_blank", rel: "noopener noreferrer" }, "Ver a morada no mapa") : null,
      reason, out, h("div", { class: "actions" }, accept, refuse));
  }

  /* --- aspeto --- */
  function tabLook() {
    const file = h("input", { type: "file", accept: "image/png,image/svg+xml", onchange: (e) => {
      const f = e.target.files[0];
      if (!f) return;
      if (!/^image\/(png|svg\+xml)$/.test(f.type)) return say(msg, "Usa um ficheiro PNG ou SVG.");
      if (f.size > 250 * 1024) return say(msg, "Ficheiro demasiado grande (máx. 250 KB). Usa um logo pequeno.");
      const r = new FileReader();
      r.onload = () => {
        const ok = safeLogo(String(r.result));
        if (!ok) return say(msg, "Imagem não aceite.");
        draft.logo = ok; preview(); render();
      };
      r.readAsDataURL(f);
    } });
    const btn = h("input", { type: "color", value: draft.btn, oninput: (e) => { draft.btn = e.target.value; preview(); } });
    return [
      h("h4", {}, "Logo"),
      h("div", { class: "logo-row" },
        draft.logo ? h("img", { src: draft.logo, alt: "Logo", class: "logo-prev" }) : h("span", { class: "hint" }, "Sem logo (a usar o símbolo por omissão)."),
        file,
        draft.logo ? h("button", { type: "button", class: "link", onclick: () => { draft.logo = ""; preview(); render(); } }, "Remover logo") : null),
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: draft.logoOnly, onchange: (e) => { draft.logoOnly = e.target.checked; preview(); } }), h("span", {}, "Mostrar só o logo (esconder o texto)")),
      h("h4", {}, "Cores (degradê)"),
      h("div", { class: "palettes" }, ...PALETTES.map((p) => h("button", { type: "button", class: "pal", "aria-pressed": String(draft.palette === p.id),
        onclick: () => { draft.palette = p.id; preview(); render(); } },
        h("i", { style: `background:linear-gradient(135deg,${p.c[0]},${p.c[1]} 55%,${p.c[2]})` }), p.name))),
      h("h4", {}, "Cor dos botões (sólida)"),
      h("div", { class: "logo-row" }, btn, h("span", { class: "hint" }, "Aplica-se ao botão “Perto de mim” e aos botões principais.")),
      saveBar()];
  }

  /* --- textos --- */
  function tabText() {
    const t = draft.texts;
    const inp = (label, get, set, max = 80) => field(label, h("input", { type: "text", maxlength: String(max), value: get(), oninput: (e) => { set(e.target.value); preview(); } }));
    return [
      h("div", { class: "row2" }, inp("Nome (parte 1)", () => draft.brand1, (v) => (draft.brand1 = v), 30), inp("Nome (parte 2, com cor)", () => draft.brand2, (v) => (draft.brand2 = v), 30)),
      inp("Texto da pesquisa", () => t.searchPlaceholder, (v) => (t.searchPlaceholder = v)),
      inp("Botão “perto de mim”", () => t.near, (v) => (t.near = v), 30),
      h("div", { class: "row2" }, inp("Título dos géneros", () => t.genreTitle, (v) => (t.genreTitle = v), 30), inp("Título dos tipos", () => t.kindTitle, (v) => (t.kindTitle = v), 30)),
      inp("Botão de sugerir", () => t.suggest, (v) => (t.suggest = v), 40),
      field("Texto no fundo do painel", h("textarea", { rows: "3", maxlength: "400", oninput: (e) => { t.footer = e.target.value; preview(); } }, t.footer)),
      saveBar()];
  }

  /* --- filtros --- */
  function tabFilt() {
    const row = (store, key, def) => {
      const cur = store[key] || {};
      const label = h("input", { type: "text", maxlength: "30", value: cur.label || def, oninput: (e) => { store[key] = { ...(store[key] || {}), label: e.target.value }; preview(); } });
      const show = h("input", { type: "checkbox", checked: !cur.hidden, onchange: (e) => { store[key] = { ...(store[key] || {}), hidden: !e.target.checked }; preview(); } });
      return h("div", { class: "frow" }, label, h("label", { class: "check" }, show, h("span", {}, "Visível")));
    };
    return [
      h("h4", {}, "Géneros"), ...Object.entries(GENRES).map(([k, g]) => row(draft.genres, k, g.label)),
      h("h4", {}, "Tipos de espaço"), ...Object.entries(KIND_LABEL).map(([k, l]) => row(draft.kinds, k, l)),
      saveBar()];
  }

  /* --- comunidade --- */
  function tabCom() {
    const wrap = h("div", { class: "list" }, h("p", { class: "hint" }, "A carregar…"));
    (async () => {
      try {
        const [com, ov] = await Promise.all([B.loadCommunity(), B.loadOverrides()]);
        wrap.replaceChildren(
          h("h4", {}, `Espaços acrescentados (${com.length})`),
          ...(com.length ? com.map((c) => h("div", { class: "card slim" }, h("b", {}, (c.data && c.data.name) || c.id),
            h("button", { type: "button", class: "link", onclick: async () => { if (confirm("Remover este espaço do mapa?")) { await B.deleteCommunity(c.id); ctx.onDataChanged(); render(); } } }, "Remover"))) : [h("p", { class: "hint" }, "Nenhum.")]),
          h("h4", {}, `Correções aplicadas (${ov.length})`),
          ...(ov.length ? ov.map((o) => h("div", { class: "card slim" }, h("b", {}, (ctx.getVenue(o.venue_id) || {}).name || o.venue_id),
            h("button", { type: "button", class: "link", onclick: async () => { if (confirm("Anular esta correção?")) { await B.deleteOverride(o.venue_id); ctx.onDataChanged(); render(); } } }, "Anular"))) : [h("p", { class: "hint" }, "Nenhuma.")]));
      } catch (e) { wrap.replaceChildren(h("p", { class: "msg err" }, errText(e))); }
    })();
    return [wrap];
  }

  render();
  // Se fechar sem guardar, volta ao aspeto guardado.
  new MutationObserver((_m, obs) => { if (!document.body.contains(box)) { applyTheme(ctx.site); ctx.preview && ctx.preview(ctx.site); obs.disconnect(); } }).observe(document.body, { childList: true });
}

/* ---------- menu do utilizador ---------- */
function userMenu(anchor) {
  document.querySelector(".umenu")?.remove();
  if (!ctx.me) return openAuth();
  const close = () => { m.remove(); document.removeEventListener("mousedown", away); };
  const away = (e) => { if (!m.contains(e.target) && e.target !== anchor) close(); };
  const item = (label, fn) => h("button", { type: "button", onclick: () => { close(); fn(); } }, label);
  const m = h("div", { class: "umenu glass" },
    h("div", { class: "who" }, h("b", {}, ctx.me.name || "Conta"), h("small", {}, ctx.me.email)),
    item("Sugerir espaço", () => openSuggest()),
    item("As minhas sugestões", openMine),
    ctx.me.isAdmin ? item("Painel de administração", () => openAdmin()) : null,
    item("Sair", async () => { await B.signOut(); }));
  document.body.append(m);
  setTimeout(() => document.addEventListener("mousedown", away), 0);
}

export const isLoggedIn = () => !!ctx.me;
export const isAdmin = () => !!(ctx.me && ctx.me.isAdmin);

export async function initPanels({ site, setSite, preview, onDataChanged, getVenue, onAuthChange }) {
  Object.assign(ctx, { site, setSite, preview, onDataChanged, getVenue });
  const btn = document.getElementById("user-btn");
  if (!B.enabled || !B.ready()) return;
  btn.hidden = false;
  const refresh = async () => {
    try { ctx.me = await B.profile(); } catch { ctx.me = null; }
    btn.textContent = ctx.me ? (ctx.me.name || "Conta").split(" ")[0] : "Entrar";
    btn.classList.toggle("on", !!ctx.me);
    onAuthChange && onAuthChange(ctx.me);
  };
  btn.addEventListener("click", () => userMenu(btn));
  B.onAuth(() => refresh());
  await refresh();
}
export const setCtxSite = (s) => { ctx.site = s; };
