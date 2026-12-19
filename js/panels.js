// Janelas: entrar/registar, sugerir espaço, minhas sugestões e painel de administração.
import { SIGNAL_LABEL, STAR_SIGNALS, DEFAULT_STARS, starsWith, safeUrl } from "./classify.mjs";
import * as B from "./backend.js";
import * as T from "./taxonomy.js";
import { PALETTES, TEXT_FIELDS, applyTheme, safeLogo, tx } from "./theme.js";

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

const ctx = { site: null, setSite: () => {}, onDataChanged: () => {}, getVenue: () => null, getAll: () => [], onAuth: () => {}, me: null };
const FIELD_LABEL = { name: "Nome", kind: "Tipo", kinds: "Tipos", city: "Cidade", address: "Morada", hours: "Horário", website: "Site", instagram: "Instagram", facebook: "Facebook", genres: "Géneros", note: "Nota" };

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
  let pending = null;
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

// Escolha múltipla com possibilidade de criar novos. `list`: [{key,label,tier,hidden}]; `chosen`: Set; `custom`: Map chave -> nome (novos, ainda por aprovar).
function picker({ title, hint, list, chosen, custom, hasMore, moreLabel, addLabel, placeholder }) {
  const main = h("div", { class: "chips" });
  const sub = h("div", { class: "chips sub" });
  const input = h("input", { type: "text", maxlength: "30", placeholder, onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } } });
  const addRow = h("div", { class: "addrow" }, input, h("button", { type: "button", class: "btn small", onclick: add }, "Adicionar"));
  const visible = () => list.filter((x) => !x.hidden || chosen.has(x.key));
  let open = hasMore && (visible().some((x) => x.tier === "more" && chosen.has(x.key)) || [...custom.keys()].some((k) => chosen.has(k)));
  const toggleBtn = h("button", { type: "button", class: "chip ghost", onclick: () => { open = !open; render(); if (open) input.focus(); } });
  const item = (key, label) => h("button", { type: "button", class: "chip", "aria-pressed": String(chosen.has(key)), onclick: () => { chosen.has(key) ? chosen.delete(key) : chosen.add(key); render(); } }, label);
  function add() {
    const label = input.value.trim().replace(/[<>]/g, "").slice(0, 30);
    if (!label) return;
    const known = list.find((x) => T.sameLabel(x.label, label)) || [...custom].map(([key, l]) => ({ key, label: l })).find((x) => T.sameLabel(x.label, label));
    if (known) chosen.add(known.key);
    else {
      const key = T.newKey(label, new Set([...list.map((x) => x.key), ...custom.keys()]));
      custom.set(key, label);
      chosen.add(key);
    }
    input.value = "";
    render();
  }
  function render() {
    const v = visible();
    const customItems = [...custom].map(([k, l]) => item(k, l));
    main.replaceChildren(...v.filter((x) => x.tier === "main").map((x) => item(x.key, x.label)), ...(hasMore ? [] : customItems));
    sub.replaceChildren(...(hasMore && open ? [...v.filter((x) => x.tier === "more").map((x) => item(x.key, x.label)), ...customItems] : []));
    sub.hidden = sub.childNodes.length === 0;
    addRow.hidden = !open;
    toggleBtn.textContent = open ? "Fechar" : (hasMore ? moreLabel : addLabel);
  }
  render();
  return h("div", { class: "f" }, h("span", {}, title), hint ? h("small", {}, hint) : null, main, h("div", {}, toggleBtn), sub, addRow);
}

export function openSuggest({ venue = null, prefill = null } = {}) {
  const isEdit = !!venue;
  const base = venue || {};
  const pre = { ...base, ...(prefill || {}) };
  const msg = msgBox();
  const val = (k) => pre[k] || "";
  const name = h("input", { type: "text", maxlength: "120", required: true, value: val("name") });
  const city = h("input", { type: "text", maxlength: "80", required: !isEdit, value: val("city") });
  const address = h("input", { type: "text", maxlength: "200", required: !isEdit, placeholder: "Rua, número, código postal", value: val("address") });
  const website = h("input", { type: "url", maxlength: "200", placeholder: "https://", value: val("website") });
  const instagram = h("input", { type: "text", maxlength: "200", placeholder: "@nome ou ligação", value: val("instagram") });
  const facebook = h("input", { type: "text", maxlength: "200", placeholder: "ligação da página", value: val("facebook") });
  const hours = h("input", { type: "text", maxlength: "200", placeholder: "Ex.: Qua–Sáb 22h–04h", value: val("hours") });
  const note = h("textarea", { rows: "3", maxlength: "500", placeholder: tx(ctx.site, "sNotePlaceholder") }, val("note"));
  const kindsNow = Array.isArray(pre.kinds) && pre.kinds.length ? pre.kinds : pre.kind ? [pre.kind] : [];
  const chosenKinds = new Set(kindsNow);
  const chosenGenres = new Set(pre.genres || []);
  const customKinds = new Map(Object.entries(B.sanitizeNew(pre.newKinds)));
  const customGenres = new Map(Object.entries(B.sanitizeNew(pre.newGenres)));
  const kindPick = picker({ title: tx(ctx.site, "kindTitle"), hint: "Podes escolher vários.", list: T.kinds(), chosen: chosenKinds, custom: customKinds, hasMore: false, addLabel: "+ Outro tipo", placeholder: "Nome do novo tipo" });
  const genrePick = picker({ title: tx(ctx.site, "genreTitle"), hint: "Podes escolher vários.", list: T.genres(), chosen: chosenGenres, custom: customGenres, hasMore: true, moreLabel: "Outros géneros", placeholder: "Nome do novo género" });
  const go = h("button", { type: "submit", class: "btn" }, isEdit ? "Enviar alteração" : "Enviar sugestão");
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault();
    go.disabled = true;
    say(msg, "A procurar a morada…", "ok");
    try {
      const kinds = [...chosenKinds];
      if (!kinds.length) throw new Error("Escolhe pelo menos um tipo de espaço.");
      const data = {
        name: name.value.trim(), kinds, kind: kinds[0], city: city.value.trim(), address: address.value.trim(),
        genres: [...chosenGenres], website: website.value.trim(), instagram: instagram.value.trim(), facebook: facebook.value.trim(),
        hours: hours.value.trim(), note: note.value.trim(),
      };
      const newG = Object.fromEntries([...customGenres].filter(([k]) => chosenGenres.has(k)));
      const newK = Object.fromEntries([...customKinds].filter(([k]) => chosenKinds.has(k)));
      if (Object.keys(newG).length) data.newGenres = newG;
      if (Object.keys(newK).length) data.newKinds = newK;
      if (website.value.trim() && !safeUrl(website.value.trim())) throw new Error("O site tem de começar por http:// ou https://");
      let payload = data;
      const addressChanged = !isEdit ? true : !!data.address && (data.address !== (base.address || "") || data.city !== (base.city || ""));
      if (addressChanged) {
        const g = await B.geocode(`${data.address}, ${data.city}`) || await B.geocode(data.address);
        if (!g) throw new Error("Não encontrei esta morada no mapa. Confirma a rua, o número e a cidade.");
        data.lat = g.lat; data.lon = g.lon; data.country = g.country || "PT";
      }
      if (isEdit) {
        payload = { venueName: base.name };
        const same = (a, b) => [...(a || [])].sort().join(",") === [...(b || [])].sort().join(",");
        const baseKinds = Array.isArray(base.kinds) && base.kinds.length ? base.kinds : [base.kind];
        const ALWAYS = ["note", "lat", "lon", "country", "newGenres", "newKinds"];
        for (const [k, v] of Object.entries(data)) {
          if (ALWAYS.includes(k)) { payload[k] = v; continue; }
          const changed = k === "genres" ? !same(v, base.genres) : k === "kinds" ? !same(v, baseKinds) : String(base[k] ?? "") !== String(v ?? "");
          if (changed) payload[k] = v;
        }
        if (Object.keys(payload).filter((k) => !["note", "lat", "lon", "country", "venueName", "newGenres", "newKinds"].includes(k)).length === 0) throw new Error("Não alteraste nada.");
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
    field("Nome do espaço", name), field("Cidade", city), field("Morada exata", address),
    kindPick, genrePick,
    field("Site", website), h("div", { class: "row2" }, field("Instagram", instagram), field("Facebook", facebook)),
    field("Horário", hours), field(tx(ctx.site, "sNoteLabel"), note), msg, go);
  openModal(isEdit ? "Sugerir alteração" : "Sugerir espaço", form);
}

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
const fmtDate = (d) => new Date(d).toLocaleDateString("pt-PT");

export function openAdmin(tabName = "sug") {
  const draft = structuredClone(ctx.site);
  const body = h("div", {});
  const box = openModal("Painel de administração", body, { wide: true });
  const msg = msgBox();
  const TABS = [["sug", "Sugestões"], ["look", "Aspeto"], ["text", "Textos"], ["filt", "Filtros"], ["star", "Estrelas"], ["com", "Comunidade"]];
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
    msg.textContent = "";
    body.replaceChildren(
      h("div", { class: "seg block tabs" }, ...TABS.map(([k, l]) => h("button", { type: "button", "aria-pressed": String(k === tab), onclick: () => { tab = k; render(); } }, l))),
      h("div", { class: "pane" }, ...[{ sug: tabSug, look: tabLook, text: tabText, filt: tabFilt, star: tabStars, com: tabCom }[tab]()]));
  }

  // Géneros e tipos novos propostos numa sugestão passam a existir no site quando a sugestão é aceite.
  async function adoptNew(d) {
    const ng = B.sanitizeNew(d.newGenres);
    const nk = B.sanitizeNew(d.newKinds);
    if (!Object.keys(ng).length && !Object.keys(nk).length) return;
    const next = structuredClone(ctx.site);
    for (const [k, l] of Object.entries(ng)) if (!T.hasGenre(k)) { next.genres[k] = { label: l, custom: true }; draft.genres[k] = { label: l, custom: true }; }
    for (const [k, l] of Object.entries(nk)) if (!T.hasKind(k)) { next.kinds[k] = { label: l, custom: true }; draft.kinds[k] = { label: l, custom: true }; }
    await B.saveSite(next);
    ctx.setSite(next);
  }

  /* --- sugestões --- */
  function tabSug() {
    const wrap = h("div", { class: "list" }, h("p", { class: "hint" }, "A carregar…"));
    const nameOf = (s) => (s.data && (s.data.name || s.data.venueName)) || (ctx.getVenue(s.venue_id) || {}).name || s.venue_id || "Espaço";
    (async () => {
      try {
        const [pend, done] = await Promise.all([B.pendingSubmissions(), B.reviewedSubmissions()]);
        const out = msgBox();
        wrap.replaceChildren(
          h("h4", {}, `Por rever (${pend.length})`),
          ...(pend.length ? pend.map(card) : [h("p", { class: "hint" }, "Nada por rever. 🎉")]),
          done.length ? h("h4", {}, `Histórico (${done.length})`) : null,
          done.length ? h("button", { type: "button", class: "link danger", onclick: async () => {
            if (!confirm("Apagar TODO o histórico de sugestões já revistas? Isto não se pode desfazer.")) return;
            try { const n = await B.clearReviewed(); say(out, `${n} apagadas.`, "ok"); setTimeout(render, 600); } catch (e) { say(out, errText(e)); }
          } }, "Apagar todo o histórico") : null,
          done.length ? out : null,
          ...done.map((s) => h("div", { class: "card slim" },
            h("div", { class: "grow" }, h("b", {}, nameOf(s)), h("small", {}, `${s.email} · ${fmtDate(s.created_at)} · ${s.kind === "new" ? "Novo espaço" : "Alteração"}`)),
            h("span", { class: "tag " + s.status }, STATUS[s.status]),
            h("button", { type: "button", class: "link danger", onclick: async () => {
              if (!confirm(`Apagar do histórico: ${nameOf(s)}?`)) return;
              try { await B.deleteSubmission(s.id); render(); } catch (e) { say(out, errText(e)); }
            } }, "Apagar"))));
      } catch (e) { wrap.replaceChildren(h("p", { class: "msg err" }, errText(e))); }
    })();
    return [wrap];
  }
  function card(s) {
    const d = s.data || {};
    const cur = s.kind === "edit" ? ctx.getVenue(s.venue_id) : null;
    const nk = B.sanitizeNew(d.newKinds);
    const ng = B.sanitizeNew(d.newGenres);
    const lab = (k, v) => (k === "kinds" || k === "kind" ? (nk[v] ? `${nk[v]} (novo)` : T.kindLabel(v)) : (ng[v] ? `${ng[v]} (novo)` : T.genreLabel(v)));
    const rows = Object.entries(d).filter(([k]) => FIELD_LABEL[k] && d[k] !== "" && !(k === "kind" && d.kinds) && !(Array.isArray(d[k]) && !d[k].length)).map(([k, v]) => {
      const show = (x) => (Array.isArray(x) ? x.map((g) => lab(k, g)).join(", ") : k === "kind" ? lab(k, x) : String(x ?? ""));
      const was = cur && k !== "note" ? (k === "kinds" ? cur.kinds : cur[k]) : null;
      return h("tr", {}, h("th", {}, FIELD_LABEL[k]), h("td", {}, cur && k !== "note" ? h("span", {}, h("s", {}, show(was) || "—"), " → ", h("b", {}, show(v))) : show(v)));
    });
    const reason = h("textarea", { rows: "2", maxlength: "400", placeholder: "O que deve ser revisto? (vai por email)", hidden: true });
    const out = msgBox();
    const act = async (decision) => {
      if (decision === "rejected" && reason.hidden) { reason.hidden = false; reason.focus(); say(out, "Escreve o motivo e carrega outra vez em Recusar.", "ok"); return; }
      btns.forEach((b) => (b.disabled = true));
      try {
        const r = await B.review(s.id, decision, reason.value.trim());
        let extra = "";
        if (decision === "approved") { try { await adoptNew(d); } catch (e) { extra = " Mas não consegui acrescentar os géneros/tipos novos: " + errText(e); } }
        ctx.onDataChanged();
        const good = r.emailed && !extra;
        say(out, (r.emailed ? "Feito. Email enviado." : `Feito, mas o email não saiu${r.emailError ? " (" + r.emailError + ")" : ""}.`) + extra, good ? "ok" : "err");
        setTimeout(render, 1400);
      } catch (e) { say(out, errText(e)); btns.forEach((b) => (b.disabled = false)); }
    };
    const accept = h("button", { type: "button", class: "btn small", onclick: () => act("approved") }, "Aceitar");
    const refuse = h("button", { type: "button", class: "btn small ghost", onclick: () => act("rejected") }, "Recusar");
    const btns = [accept, refuse];
    const map = d.lat != null ? safeUrl(`https://www.openstreetmap.org/?mlat=${Number(d.lat)}&mlon=${Number(d.lon)}#map=18/${Number(d.lat)}/${Number(d.lon)}`) : "";
    return h("div", { class: "card" },
      h("div", { class: "card-h" }, h("b", {}, d.name || d.venueName || (cur && cur.name) || "Espaço"), h("span", { class: "tag pending" }, s.kind === "new" ? "Novo espaço" : "Alteração")),
      h("small", {}, `${s.email} · ${fmtDate(s.created_at)}`),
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
      h("p", { class: "hint" }, h("b", {}, "Tamanho ideal: "), "PNG ou SVG com fundo transparente. O logo aparece no topo com 30 px de altura e no máximo 150 px de largura, por isso exporta ao triplo para ficar nítido: ",
        h("b", {}, "450 × 90 px"), " (formato horizontal, 5:1) ou, se for só um símbolo, ", h("b", {}, "90 × 90 px"), " (quadrado). Máximo 250 KB."),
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
    const groups = [...new Set(TEXT_FIELDS.map((f) => f[3]))];
    return [
      h("h4", {}, "Nome"),
      h("div", { class: "row2" }, inp("Nome (parte 1)", () => draft.brand1, (v) => (draft.brand1 = v), 30), inp("Nome (parte 2, com cor)", () => draft.brand2, (v) => (draft.brand2 = v), 30)),
      ...groups.flatMap((g) => [
        h("h4", {}, g),
        ...TEXT_FIELDS.filter((f) => f[3] === g).map(([k, label, def, , long]) => long
          ? field(label, h("textarea", { rows: "3", maxlength: "400", placeholder: def, oninput: (e) => { t[k] = e.target.value; preview(); } }, t[k] || ""))
          : field(label, h("input", { type: "text", maxlength: "80", placeholder: def, value: t[k] || "", oninput: (e) => { t[k] = e.target.value; preview(); } }))),
      ]),
      h("p", { class: "hint" }, "Se deixares um campo vazio, volta a aparecer o texto original."),
      saveBar()];
  }

  /* --- filtros: géneros e tipos (os existentes, os extra e os que acrescentares) --- */
  function tabFilt() {
    const row = (store, e) => {
      const set = (patch) => { store[e.key] = { ...(store[e.key] || {}), ...patch }; preview(); };
      const label = h("input", { type: "text", maxlength: "30", value: e.label, oninput: (ev) => set({ label: ev.target.value }) });
      const show = h("input", { type: "checkbox", checked: !e.hidden, onchange: (ev) => set({ hidden: !ev.target.checked }) });
      return h("div", { class: "frow" }, label, h("label", { class: "check" }, show, h("span", {}, "Visível")),
        e.custom ? h("button", { type: "button", class: "link danger", onclick: () => { if (confirm(`Apagar “${e.label}”? Os espaços que o usam deixam de o mostrar.`)) { delete store[e.key]; preview(); render(); } } }, "Apagar") : null);
    };
    const adder = (store, list, word) => {
      const input = h("input", { type: "text", maxlength: "30", placeholder: `Novo ${word}` });
      const go = () => {
        const label = input.value.trim().replace(/[<>]/g, "");
        if (!label) return;
        if (list().some((x) => T.sameLabel(x.label, label))) return say(msg, `Já existe um ${word} com esse nome.`);
        store[T.newKey(label, new Set(list().map((x) => x.key)))] = { label, custom: true };
        preview(); render();
      };
      return h("div", { class: "addrow" }, input, h("button", { type: "button", class: "btn small", onclick: go }, "Adicionar"));
    };
    return [
      h("h4", {}, "Géneros"), ...T.genres().map((e) => row(draft.genres, e)), adder(draft.genres, T.genres, "género"),
      h("h4", {}, "Tipos de espaço"), ...T.kinds().map((e) => row(draft.kinds, e)), adder(draft.kinds, T.kinds, "tipo"),
      h("p", { class: "hint" }, "Os géneros extra (Techno, Drum & Bass, Hip-hop…) aparecem em “Mais géneros”. Desmarca “Visível” nos que não queres."),
      saveBar()];
  }

  /* --- estrelas: o critério da confiança --- */
  function tabStars() {
    const c = draft.stars;
    const dist = h("div", { class: "dist" });
    const refresh = () => {
      const cnt = [0, 0, 0, 0, 0, 0];
      let hidden = 0;
      for (const v of ctx.getAll()) {
        if (v.status === "closed") continue;
        const n = starsWith(v, c);
        cnt[n]++;
        if (n <= c.hideMax) hidden++;
      }
      dist.replaceChildren(...[1, 2, 3, 4, 5].map((n) => h("span", {}, h("b", {}, "★".repeat(n)), " " + cnt[n])), h("span", {}, `Escondidos por omissão: ${hidden}`));
    };
    const num = (label, get, set, { min = 0, max = 10, step = 1 } = {}) => field(label, h("input", { type: "number", min: String(min), max: String(max), step: String(step), value: String(get()),
      oninput: (e) => { const n = Number(e.target.value); if (e.target.value !== "" && Number.isFinite(n)) { set(n); preview(); refresh(); } } }));
    const sig = (k) => num(SIGNAL_LABEL[k] || k, () => c.w[k], (n) => (c.w[k] = n));
    refresh();
    return [
      h("p", { class: "hint" }, "A pontuação de cada espaço soma os pontos dos sinais que a varredura encontrou. As estrelas saem dessa pontuação. Tudo aqui muda só como os espaços são mostrados e ordenados; o que a varredura diária apanha mantém-se."),
      h("h4", {}, "Pontos por sinal"),
      h("div", { class: "grid3" }, ...STAR_SIGNALS.base.map(sig)),
      h("p", { class: "hint" }, "Música ao vivo: conta só o sinal mais forte que o espaço tiver."),
      h("div", { class: "grid3" }, ...STAR_SIGNALS.live.map(sig)),
      h("p", { class: "hint" }, "Género: conta só o sinal mais forte que o espaço tiver."),
      h("div", { class: "grid3" }, ...STAR_SIGNALS.genre.map(sig)),
      h("h4", {}, "Pontos precisos para cada nível"),
      h("div", { class: "grid3" }, ...[2, 3, 4, 5].map((n, i) => num(`${"★".repeat(n)} a partir de`, () => c.t[i], (v) => (c.t[i] = v), { max: 20 }))),
      h("p", { class: "hint" }, "Abaixo do valor das 2 estrelas fica com 1."),
      h("h4", {}, "Bónus por várias fontes"),
      h("div", { class: "grid3" },
        num("Estrelas a somar", () => c.bonus, (v) => (c.bonus = v), { max: 4 }),
        num("Nº de fontes (OSM, Overture, site)", () => c.bonusSources, (v) => (c.bonusSources = v), { min: 1, max: 5 }),
        num("Pontos mínimos para ter o bónus", () => c.bonusMin, (v) => (c.bonusMin = v), { max: 20 })),
      h("h4", {}, "Mínimo garantido pela confiança da varredura"),
      h("div", { class: "grid3" }, ...[["high", "Alta"], ["medium", "Média"], ["low", "Baixa"]].map(([k, l]) => num(`${l}: pelo menos (estrelas)`, () => c.floor[k], (v) => (c.floor[k] = v), { min: 1, max: 5 }))),
      h("h4", {}, "Verificado à mão e escondidos"),
      h("div", { class: "grid3" },
        num("Estrelas de um espaço verificado", () => c.verified, (v) => (c.verified = v), { min: 1, max: 5 }),
        num("Esconder por omissão até (estrelas)", () => c.hideMax, (v) => (c.hideMax = v), { max: 5 })),
      h("p", { class: "hint" }, "Quem tem este número de estrelas ou menos só aparece se marcarem a caixa dos bares e clubes generalistas. Põe 0 para mostrar tudo."),
      h("h4", {}, "Como ficam os espaços com estes valores"),
      dist,
      h("button", { type: "button", class: "link", onclick: () => { Object.assign(c, structuredClone(DEFAULT_STARS)); preview(); render(); } }, "Repor os valores originais"),
      saveBar()];
  }

  /* --- comunidade --- */
  function tabCom() {
    const wrap = h("div", { class: "list" }, h("p", { class: "hint" }, "A carregar…"));
    const out = msgBox();
    const del = (fn, question) => async () => {
      if (!confirm(question)) return;
      try { await fn(); ctx.onDataChanged(); render(); } catch (e) { say(out, errText(e)); }
    };
    (async () => {
      try {
        const [com, ov] = await Promise.all([B.loadCommunity(), B.loadOverrides()]);
        const changed = (d) => (d && d.hidden ? "escondido do mapa" : "alterou: " + (Object.keys(d || {}).filter((k) => !["name", "lat", "lon", "country"].includes(k)).map((k) => FIELD_LABEL[k] || k).join(", ") || "—"));
        wrap.replaceChildren(
          h("h4", {}, `Espaços acrescentados (${com.length})`),
          ...(com.length ? com.map((c) => h("div", { class: "card slim" },
            h("div", { class: "grow" }, h("b", {}, (c.data && c.data.name) || c.id), h("small", {}, (c.data && [c.data.city, c.data.address].filter(Boolean).join(" · ")) || "")),
            h("button", { type: "button", class: "link danger", onclick: del(() => B.deleteCommunity(c.id), `Apagar “${(c.data && c.data.name) || c.id}” do mapa?`) }, "Apagar"))) : [h("p", { class: "hint" }, "Nenhum.")]),
          h("h4", {}, `Correções aplicadas (${ov.length})`),
          ...(ov.length ? ov.map((o) => {
            const known = ctx.getVenue(o.venue_id);
            const nm = (o.data && o.data.name) || (known && known.name) || `Espaço ${o.venue_id}`;
            return h("div", { class: "card slim" },
              h("div", { class: "grow" }, h("b", {}, nm), h("small", {}, changed(o.data) + (known || (o.data && o.data.hidden) ? "" : " · já não existe nos dados"))),
              h("button", { type: "button", class: "link danger", onclick: del(() => B.deleteOverride(o.venue_id), `Apagar esta correção de “${nm}”? O espaço volta ao que está nos dados originais.`) }, "Apagar"));
          }) : [h("p", { class: "hint" }, "Nenhuma.")]),
          out);
      } catch (e) { wrap.replaceChildren(h("p", { class: "msg err" }, errText(e))); }
    })();
    return [wrap];
  }

  render();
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

export async function initPanels({ site, setSite, preview, onDataChanged, getVenue, getAll, onAuthChange }) {
  Object.assign(ctx, { site, setSite, preview, onDataChanged, getVenue, getAll });
  const btn = document.getElementById("user-btn");
  if (!B.enabled || !B.ready()) return;
  btn.hidden = false;
  const refresh = async () => {
    try { ctx.me = await B.profile(); } catch { ctx.me = null; }
    btn.textContent = ctx.me ? (ctx.me.name || "Conta").split(" ")[0] : tx(ctx.site, "login");
    btn.classList.toggle("on", !!ctx.me);
    onAuthChange && onAuthChange(ctx.me);
  };
  btn.addEventListener("click", () => userMenu(btn));
  B.onAuth(() => refresh());
  await refresh();
}
export const setCtxSite = (s) => { ctx.site = s; };
// Atualiza o texto do botão "Entrar" quando o administrador muda os textos.
export function relabel(site) {
  const btn = document.getElementById("user-btn");
  if (btn && !ctx.me) btn.textContent = tx(site || ctx.site, "login");
}
