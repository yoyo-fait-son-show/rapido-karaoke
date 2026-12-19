$("#star").innerHTML = STAR_SVG;
let token = localStorage.getItem("rk_admin") || "";
let data = null;
let filter = "all";
let query = "";
const openIds = new Set();
let seenIds = null;
let lastListHtml = "";
let pollTimer = null;
let currentTab = "regie";
let epDraft = [];
let busy = false;

const A = (path, opts = {}) => api(path, { ...opts, token });

// ---------- Connexion ----------
async function start() {
  if (token) {
    try { await loadData(); return showAdmin(); } catch (e) { if (e.status !== 401) { toast(e.message, true); } }
  }
  const st = await api("/api/admin/status").catch(() => ({ needs_setup: false }));
  $("#login").classList.remove("hidden");
  if (st.needs_setup) {
    $("#login-hint").textContent = "Première connexion : choisis le mot de passe admin (6 caractères minimum). Garde-le bien.";
    $("#pw2wrap").classList.remove("hidden");
    $("#pw").autocomplete = "new-password";
    $("#loginbtn").textContent = "Créer le mot de passe";
    $("#loginform").dataset.mode = "setup";
  } else {
    $("#login-hint").textContent = "Entre ton mot de passe admin.";
  }
  $("#pw").focus();
}
$("#loginform").addEventListener("submit", async (e) => {
  e.preventDefault();
  const setup = $("#loginform").dataset.mode === "setup";
  if (setup && $("#pw").value !== $("#pw2").value) return toast("Les deux mots de passe ne correspondent pas.", true);
  try {
    const r = await api(setup ? "/api/admin/setup" : "/api/admin/login", { method: "POST", body: { password: $("#pw").value } });
    token = r.token;
    localStorage.setItem("rk_admin", token);
    await loadData();
    $("#login").classList.add("hidden");
    showAdmin();
  } catch (err) { toast(err.message, true); }
});

function showAdmin() {
  $("#admin").classList.remove("hidden");
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (!busy) loadData().catch(() => {}); }, 3000);
}

// ---------- Données ----------
async function loadData() {
  try {
    data = await A("/api/admin/data");
    $("#live-txt").textContent = "En direct";
    $(".pulse").classList.remove("off");
  } catch (e) {
    $("#live-txt").textContent = e.status === 401 ? "Déconnecté" : "Connexion perdue…";
    $(".pulse").classList.add("off");
    if (e.status === 401) { localStorage.removeItem("rk_admin"); location.reload(); }
    throw e;
  }
  $("#a-title").textContent = data.settings.title;
  if (currentTab === "regie") renderRegie();
  return data;
}

function fmtTime(ts) {
  const d = new Date(ts), now = new Date();
  const hm = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? hm : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) + " " + hm;
}
const plural = (n, w) => `${n} ${w}${n > 1 ? "s" : ""}`;
const sizeLabel = (n) => (n === 1 ? "Solo" : n + " 🎤");

// ---------- Régie ----------
function renderRegie() {
  const c = data.counts, s = data.settings;
  $("#counts").innerHTML = `
    <span class="chip ${c.inscrits >= s.cap ? "warn" : "ok"}">${c.inscrits}/${s.cap} inscrits</span>
    ${c.attente ? `<span class="chip warn">${c.attente} en attente</span>` : ""}
    ${c.ajouts ? `<span class="chip info">${plural(c.ajouts, "ajout")}</span>` : ""}
    ${s.checkin_open ? `<span class="chip">${plural(c.presents, "présent")}</span>` : ""}
    ${c.deguises ? `<span class="chip warn">⭐ ${plural(c.deguises, "déguisé")}</span>` : ""}
    ${c.passes ? `<span class="chip">${c.passes} ont chanté</span>` : ""}`;
  renderList();
  renderDuel();
  renderStage();
}

function matches(g) {
  if (filter === "present" && !g.present) return false;
  if (filter === "verify" && g.track === "ok") return false;
  if (filter === "attente" && g.status !== "attente") return false;
  if (filter === "ajout" && g.status !== "ajout") return false;
  if (filter === "costumed" && !g.costumed) return false;
  if (filter === "passe" && g.state !== "passe") return false;
  if (query) {
    const hay = (g.name + " " + g.title + " " + g.artist + " " + g.code).toLowerCase();
    if (!hay.includes(query)) return false;
  }
  return true;
}

function badges(g) {
  const out = [`<span class="chip">${sizeLabel(g.size)}</span>`];
  if (g.costumed) out.push(`<span class="chip warn">⭐ Déguisé</span>`);
  if (g.status === "attente") out.push(`<span class="chip warn">Attente n°${g.wait_rank}</span>`);
  if (g.status === "ajout") out.push(`<span class="chip info">Ajout sur place</span>`);
  out.push(`<span class="chip ${g.track === "ok" ? "ok" : g.track === "a_changer" ? "bad" : "warn"}">${TRACK_LABEL[g.track]}</span>`);
  if (g.present) out.push(`<span class="chip ok">Présent</span>`);
  if (g.state === "duel") out.push(`<span class="chip bad">⚔️ En duel</span>`);
  if (g.state === "scene") out.push(`<span class="chip bad">🎤 Sur scène</span>`);
  if (g.state === "file") out.push(`<span class="chip warn">🏆 Place gagnée</span>`);
  if (g.state === "passe") out.push(`<span class="chip">A chanté ✓</span>`);
  if (g.duels_lost && g.state !== "passe") out.push(`<span class="chip">${plural(g.duels_lost, "duel perdu").replace("duel perdus", "duels perdus")}</span>`);
  return out.join("");
}

function itemHtml(g, fresh) {
  const free = g.state === "libre";
  return `<details class="item${fresh ? " fresh" : ""}" data-id="${g.id}"${openIds.has(g.id) ? " open" : ""}>
    <summary>
      <span class="nm">${esc(g.name)}</span><span class="time">${fmtTime(g.created_at)}</span>
      <span class="sg"><strong>${esc(g.title)}</strong> — ${esc(g.artist)}</span>
      ${g.costume ? `<span class="costume">👗 ${esc(g.costume)}</span>` : ""}
      <span class="bd">${badges(g)}</span>
    </summary>
    <div class="actions">
      ${g.track !== "ok" ? `<button class="btn sm green" data-act="track_ok" data-id="${g.id}">✅ Piste OK</button>` : ""}
      ${g.track !== "a_changer" ? `<button class="btn sm red" data-act="track_bad" data-id="${g.id}">❌ À changer</button>` : ""}
      ${g.track !== "a_verifier" ? `<button class="btn sm ghost" data-act="track_reset" data-id="${g.id}">↺ À vérifier</button>` : ""}
      ${g.costumed ? `<button class="btn sm ghost" data-act="uncostume" data-id="${g.id}">Retirer ⭐</button>` : `<button class="btn sm" data-act="costume" data-id="${g.id}">⭐ Déguisé</button>`}
      ${g.present ? `<button class="btn sm ghost" data-act="absent_flag" data-id="${g.id}">Marquer absent</button>` : `<button class="btn sm ghost" data-act="present" data-id="${g.id}">Marquer présent</button>`}
      ${free ? `<button class="btn sm pink" data-act="queue" data-id="${g.id}">🏆 Place d'office</button>` : ""}
      ${g.state === "passe" ? `<button class="btn sm ghost" data-act="unpass" data-id="${g.id}">Remettre (n'a pas chanté)</button>` : ""}
      <select data-act="status" data-id="${g.id}" title="Statut">${["inscrit", "attente", "ajout"].map((v) => `<option value="${v}"${v === g.status ? " selected" : ""}>${STATUS_LABEL[v]}</option>`).join("")}</select>
      ${g.state !== "duel" ? `<button class="btn sm red" data-act="delete" data-id="${g.id}">Supprimer</button>` : ""}
      <span class="small muted" style="width:100%">Code ${esc(g.code)}${g.contact ? ` · Contact : ${esc(g.contact)}` : ""}${g.track_note ? ` · Note : ${esc(g.track_note)}` : ""}</span>
    </div>
  </details>`;
}

function renderList() {
  const gs = data.groups;
  const first = seenIds === null;
  if (first) seenIds = new Set(gs.map((g) => g.id));
  const n = (f) => gs.filter((g) => {
    if (f === "present") return g.present; if (f === "verify") return g.track !== "ok";
    if (f === "attente") return g.status === "attente"; if (f === "ajout") return g.status === "ajout";
    if (f === "costumed") return g.costumed; if (f === "passe") return g.state === "passe"; return true; }).length;
  $$("#filters .f").forEach((b) => { b.innerHTML = b.textContent.replace(/\s*\d+$/, "") + `<span class="n">${n(b.dataset.f)}</span>`; });

  const shown = gs.filter(matches);
  const freshIds = new Set(gs.filter((g) => !seenIds.has(g.id)).map((g) => g.id));
  const html = shown.length
    ? shown.map((g) => itemHtml(g, freshIds.has(g.id))).join("")
    : `<div class="empty">${gs.length ? "Personne pour ce filtre." : "Pas encore d'inscription. Elles apparaîtront ici en direct."}</div>`;
  if (html !== lastListHtml || freshIds.size) {
    $("#list").innerHTML = html;
    lastListHtml = html;
    if (freshIds.size && !first) toast(freshIds.size > 1 ? `${freshIds.size} nouvelles inscriptions` : `Nouvelle inscription : ${gs.find((g) => freshIds.has(g.id)).name}`);
  }
  freshIds.forEach((id) => seenIds.add(id));
}

// ----- Panneau duel -----
function duelistCard(d, side) {
  if (!d) return `<div class="duelist empty">—</div>`;
  return `<div class="duelist">
    <div class="nm">${esc(d.name)}</div>
    <div class="sg">${esc(d.title)} — ${esc(d.artist)}</div>
    <div class="meta"><span class="chip">${sizeLabel(d.size)}</span>${d.costumed ? `<span class="chip warn">⭐</span>` : ""}${d.track !== "ok" ? `<span class="chip ${d.track === "a_changer" ? "bad" : "warn"}">${TRACK_LABEL[d.track]}</span>` : ""}${d.duels_lost ? `<span class="chip">revanche</span>` : ""}</div>
    <button class="btn green block" data-act="duel_win" data-id="${d.id}">🏆 ${side} gagne</button>
    <button class="btn sm ghost block" data-act="duel_replace" data-id="${d.id}" style="margin-top:6px">Absent → tirer un remplaçant</button>
  </div>`;
}
function renderDuel() {
  const p = data.pool, s = data.settings, d = data.duel;
  let note;
  if (!s.checkin_open) note = "Avant la soirée : le tirage ne prend que les présents. Active le mode soirée le 15 janvier.";
  else if (d) note = "La roue a tourné ? Clique sur l'épreuve tombée, elle s'affiche à l'écran. Puis désigne le gagnant.";
  else note = `${plural(p.total, "candidat")} dans le tirage${p.costumed ? `, dont ${p.costumed} déguisé${p.costumed > 1 ? "s" : ""} (2 fois plus de chances)` : ""}.`;
  if (!d && p.auto === "attente") note += " Plus assez d'inscrits : la liste d'attente est entrée dans le tirage.";
  if (!d && p.auto === "ajout") note += " Les ajouts sur place sont entrés dans le tirage.";
  $("#pool-note").textContent = note;

  let html;
  if (!d) {
    html = `<button class="btn pink block xl" data-act="duel_start"${p.total >= 2 ? "" : " disabled"}>⚔️ Lancer un duel</button>
      ${p.total === 1 ? `<p class="small muted" style="margin:8px 0 0">Il ne reste qu'un candidat : utilise « 🏆 Place d'office » dans sa fiche à gauche.</p>` : ""}`;
  } else {
    const eps = s.epreuves.map((e) => `<button class="tbtn${d.epreuve && d.epreuve.id === e.id ? " on" : ""}" style="--c:${esc(e.color)}" data-ep="${esc(e.id)}">${esc(e.name)}</button>`).join("");
    html = `<div class="duel-grid pop">${duelistCard(d.a, "A")}<div class="vs">VS</div>${duelistCard(d.b, "B")}</div>
      <div class="small muted" style="margin:12px 0 6px">Épreuve tombée sur la roue : ${d.epreuve ? `<strong class="gold">${esc(d.epreuve.name)}</strong>` : "<em>pas encore choisie</em>"}</div>
      <div class="theme-grid">${eps}</div>
      <button class="btn sm red" data-act="duel_cancel" style="margin-top:12px">Annuler le duel</button>`;
  }
  const key = JSON.stringify([d, p.total, s.checkin_open, s.epreuves]);
  if ($("#duel").dataset.key !== key) { $("#duel").dataset.key = key; $("#duel").innerHTML = html; }
}

function renderStage() {
  const gs = data.groups;
  const scene = gs.find((g) => g.state === "scene");
  const queue = gs.filter((g) => g.state === "file").sort((a, b) => a.queue_pos - b.queue_pos);
  const epName = (id) => { const e = data.settings.epreuves.find((x) => x.id === id); return e ? e.name : null; };
  let sc;
  if (scene) {
    const ep = epName(scene.picked_theme);
    sc = `<div class="stage-card pop">
      <div class="nm">${esc(scene.name)}</div>
      <div class="sg"><strong>${esc(scene.title)}</strong> — ${esc(scene.artist)}</div>
      <div class="meta"><span class="chip">${sizeLabel(scene.size)}</span>${scene.costumed ? `<span class="chip warn">⭐ Déguisé</span>` : ""}<span class="chip">${ep ? "🏆 Duel gagné : " + esc(ep) : "🏆 Place d'office"}</span><span class="chip ${scene.track === "ok" ? "ok" : "warn"}">${TRACK_LABEL[scene.track]}</span></div>
      ${scene.costume ? `<div class="small muted" style="margin-top:8px">👗 ${esc(scene.costume)}</div>` : ""}
      <div class="btns"><button class="btn green" style="padding:14px 22px;font-size:17px" data-act="next">✅ Chanson terminée</button><button class="btn sm red" data-act="absent" data-id="${scene.id}">Absent</button></div>
    </div>`;
  } else if (queue.length) {
    sc = `<div class="empty">Personne sur scène.<br><br><button class="btn green" data-act="next">Faire monter le prochain</button></div>`;
  } else {
    sc = `<div class="empty">Personne sur scène. Lance un duel pour que quelqu'un gagne sa place !</div>`;
  }
  const prep = queue.length
    ? queue.map((g, i) => `<div class="prep-card pop"><div class="rank">${i + 1}</div>
        <div class="nm">${esc(g.name)} <span class="small muted">· ${sizeLabel(g.size)}</span></div>
        <div class="sg">${esc(g.title)} — ${esc(g.artist)}</div>
        <div class="btns"><button class="btn sm ghost" data-act="unqueue" data-id="${g.id}">Remettre dans le tirage</button><button class="btn sm red" data-act="absent" data-id="${g.id}">Absent</button></div></div>`).join("")
    : `<div class="empty" style="padding:14px">Personne en attente de chanter. Le gagnant du prochain duel monte directement sur scène si elle est libre.</div>`;
  const key = JSON.stringify([scene && [scene.id, scene.track, scene.costumed], queue.map((g) => g.id)]);
  if ($("#scene").dataset.key !== key) {
    $("#scene").dataset.key = key;
    $("#scene").innerHTML = sc;
    $("#prep").innerHTML = prep;
  }
}

// ---------- Actions ----------
async function post(path, body) { return A(path, { method: "POST", body: body || {} }); }
document.addEventListener("click", async (e) => {
  const ep = e.target.closest("[data-ep]");
  const b = ep || e.target.closest("button[data-act]");
  if (!b || busy) return;
  e.preventDefault();
  const id = Number(b.dataset.id);
  const act = ep ? "duel_epreuve" : b.dataset.act;
  const g = data.groups.find((x) => x.id === id);
  busy = true;
  try {
    if (act === "duel_start") {
      const r = await post("/api/admin/duel/start");
      toast(`⚔️ ${r.a} contre ${r.b}`);
    }
    else if (act === "duel_epreuve") await post("/api/admin/duel/epreuve", { id: ep.dataset.ep });
    else if (act === "duel_win") {
      const r = await post("/api/admin/duel/win", { winner: id });
      toast(`🏆 ${r.winner} gagne sa place${r.state === "scene" ? " et monte sur scène" : ""} !`);
    }
    else if (act === "duel_replace") {
      if (!confirm(`${g ? g.name : "Ce duelliste"} n'est pas là ? Il est marqué absent et un remplaçant est tiré au sort.`)) return;
      const r = await post("/api/admin/duel/replace", { id });
      toast(`Remplaçant : ${r.replacement}`);
    }
    else if (act === "duel_cancel") {
      if (!confirm("Annuler ce duel ? Les deux retournent dans le tirage.")) return;
      await post("/api/admin/duel/cancel");
    }
    else if (act === "next") await post("/api/admin/next");
    else if (act === "track_ok") await post(`/api/admin/group/${id}`, { action: "track", value: "ok" });
    else if (act === "track_reset") await post(`/api/admin/group/${id}`, { action: "track", value: "a_verifier" });
    else if (act === "track_bad") {
      const note = prompt(`Pourquoi « ${g.title} » doit changer ? (la personne verra ce message)`, "Pas trouvée en version karaoké");
      if (note === null) return;
      await post(`/api/admin/group/${id}`, { action: "track", value: "a_changer", note });
    }
    else if (act === "costume") await post(`/api/admin/group/${id}`, { action: "costumed", value: true });
    else if (act === "uncostume") await post(`/api/admin/group/${id}`, { action: "costumed", value: false });
    else if (act === "present") await post(`/api/admin/group/${id}`, { action: "present", value: true });
    else if (act === "absent_flag") await post(`/api/admin/group/${id}`, { action: "present", value: false });
    else if (act === "queue") {
      if (!confirm(`Donner sa place à « ${g.name} » sans duel ?`)) return;
      await post(`/api/admin/group/${id}`, { action: "queue" });
    }
    else if (act === "unqueue") await post(`/api/admin/group/${id}`, { action: "unqueue" });
    else if (act === "unpass") await post(`/api/admin/group/${id}`, { action: "unpass" });
    else if (act === "absent") {
      if (!confirm(`${g.name} n'est pas là ? Il sort de la file et redevient absent (il pourra revenir s'il confirme à nouveau sa présence).`)) return;
      await post(`/api/admin/group/${id}`, { action: "absent" });
    }
    else if (act === "delete") {
      if (!confirm(`Supprimer définitivement « ${g.name} » ?`)) return;
      await post(`/api/admin/group/${id}`, { action: "delete" });
      openIds.delete(id);
    }
    else return;
    await loadData();
  } catch (err) { toast(err.message, true); loadData().catch(() => {}); }
  finally { busy = false; }
});

document.addEventListener("change", async (e) => {
  const sel = e.target.closest("select[data-act]");
  if (!sel) return;
  try {
    await post(`/api/admin/group/${sel.dataset.id}`, { action: sel.dataset.act, value: sel.value });
    toast("Modifié");
    await loadData();
  } catch (err) { toast(err.message, true); loadData(); }
});

document.addEventListener("toggle", (e) => {
  const d = e.target;
  if (!d.matches || !d.matches("details.item")) return;
  const id = Number(d.dataset.id);
  if (d.open) openIds.add(id); else openIds.delete(id);
}, true);

$("#filters").addEventListener("click", (e) => {
  const f = e.target.closest(".f");
  if (!f) return;
  filter = f.dataset.f;
  $$("#filters .f").forEach((b) => b.classList.toggle("active", b === f));
  lastListHtml = "";
  renderList();
});
$("#q").addEventListener("input", () => { query = $("#q").value.trim().toLowerCase(); lastListHtml = ""; renderList(); });

// ---------- Onglets ----------
$$(".tab[data-tab]").forEach((b) => b.addEventListener("click", () => {
  currentTab = b.dataset.tab;
  $$(".tab[data-tab]").forEach((x) => x.classList.toggle("active", x === b));
  $("#tab-regie").classList.toggle("hidden", currentTab !== "regie");
  $("#tab-reglages").classList.toggle("hidden", currentTab !== "reglages");
  if (currentTab === "reglages") fillSettings();
  else { lastListHtml = ""; $("#scene").dataset.key = ""; $("#duel").dataset.key = ""; renderRegie(); }
}));

// ---------- Réglages ----------
function fillSettings() {
  const s = data.settings;
  $$("[data-set]").forEach((i) => { i.checked = !!s[i.dataset.set]; });
  $("#s-title").value = s.title; $("#s-place").value = s.place; $("#s-date").value = s.date_text;
  $("#s-cap").value = s.cap; $("#s-max").value = s.max_size; $("#s-perk").value = s.costume_perk || "";
  epDraft = s.epreuves.map((t) => ({ ...t }));
  renderEpEditor();
  const link = location.origin + "/";
  $("#share-link").value = link;
  $("#share-qr").innerHTML = qrSvg(link, 5);
}
$$("[data-set]").forEach((i) => i.addEventListener("change", async () => {
  try {
    await post("/api/admin/settings", { [i.dataset.set]: i.checked });
    toast(i.checked ? "Activé" : "Désactivé");
    await loadData();
  } catch (err) { toast(err.message, true); i.checked = !i.checked; }
}));
$("#save-infos").addEventListener("click", async () => {
  try {
    await post("/api/admin/settings", {
      title: $("#s-title").value, place: $("#s-place").value, date_text: $("#s-date").value,
      cap: Number($("#s-cap").value), max_size: Number($("#s-max").value), costume_perk: $("#s-perk").value });
    toast("Enregistré");
    await loadData();
  } catch (err) { toast(err.message, true); }
});

function renderEpEditor() {
  $("#theme-editor").innerHTML = epDraft.map((t, i) => `<div class="te-row" data-i="${i}">
    <input type="color" value="${esc(t.color)}" data-k="color">
    <input value="${esc(t.name)}" maxlength="40" data-k="name">
    <button class="iconbtn" data-move="-1" title="Monter">↑</button>
    <button class="iconbtn" data-move="1" title="Descendre">↓</button>
    <button class="iconbtn" data-del title="Retirer">✕</button></div>`).join("");
}
$("#theme-editor").addEventListener("input", (e) => {
  const row = e.target.closest(".te-row"); if (!row) return;
  const t = epDraft[Number(row.dataset.i)], k = e.target.dataset.k;
  if (k) t[k] = e.target.value;
});
$("#theme-editor").addEventListener("click", (e) => {
  const row = e.target.closest(".te-row"); if (!row) return;
  const i = Number(row.dataset.i);
  if (e.target.closest("[data-del]")) { epDraft.splice(i, 1); renderEpEditor(); }
  const mv = e.target.closest("[data-move]");
  if (mv) {
    const j = i + Number(mv.dataset.move);
    if (j < 0 || j >= epDraft.length) return;
    [epDraft[i], epDraft[j]] = [epDraft[j], epDraft[i]];
    renderEpEditor();
  }
});
$("#add-theme").addEventListener("click", () => {
  const colors = ["#8b5cf6", "#06b6d4", "#3b82f6", "#f97316", "#ef4444", "#22c55e", "#ff3d8b", "#facc15", "#14b8a6", "#a855f7"];
  epDraft.push({ name: "Nouvelle épreuve", color: colors[epDraft.length % colors.length] });
  renderEpEditor();
  const inputs = $$('#theme-editor input[data-k="name"]');
  inputs[inputs.length - 1].select();
});
$("#save-themes").addEventListener("click", async () => {
  try {
    const r = await post("/api/admin/epreuves", { epreuves: epDraft });
    epDraft = r.epreuves.map((t) => ({ ...t }));
    renderEpEditor();
    toast("Épreuves enregistrées");
    await loadData();
  } catch (err) { toast(err.message, true); }
});

$("#copy-link").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("#share-link").value); toast("Lien copié"); } catch { $("#share-link").select(); }
});
$("#dl-qr").addEventListener("click", () => {
  const qr = qrcode(0, "M"); qr.addData($("#share-link").value); qr.make();
  const n = qr.getModuleCount(), cell = 24, m = 4, size = (n + m * 2) * cell;
  const cv = document.createElement("canvas"); cv.width = cv.height = size;
  const ctx = cv.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, size, size); ctx.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + m) * cell, (r + m) * cell, cell, cell);
  const a = document.createElement("a"); a.href = cv.toDataURL("image/png"); a.download = "qr-karaoke.png"; a.click();
});
$("#export").addEventListener("click", async (e) => {
  e.preventDefault();
  try {
    const res = await fetch("/api/admin/export.csv", { headers: { authorization: "Bearer " + token } });
    if (!res.ok) throw new Error("Export impossible");
    const blob = await res.blob();
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "karaoke-chansons.csv"; a.click();
  } catch (err) { toast(err.message, true); }
});
$("#change-pw").addEventListener("click", async () => {
  try {
    const r = await post("/api/admin/password", { password: $("#new-pw").value });
    token = r.token; localStorage.setItem("rk_admin", token); $("#new-pw").value = ""; toast("Mot de passe changé");
  } catch (err) { toast(err.message, true); }
});
$("#reset").addEventListener("click", async () => {
  if (!confirm("Effacer toutes les inscriptions ? C'est définitif.")) return;
  try {
    await post("/api/admin/reset", { confirm: $("#reset-confirm").value.trim() });
    $("#reset-confirm").value = ""; toast("Inscriptions effacées"); seenIds = null; await loadData();
  } catch (err) { toast(err.message, true); }
});

start();
