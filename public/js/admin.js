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
let themeDraft = [];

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
  pollTimer = setInterval(() => loadData().catch(() => {}), 3000);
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

const themeOf = (id) => data.settings.themes.find((t) => t.id === id) || { name: id, color: "#888" };
function fmtTime(ts) {
  const d = new Date(ts), now = new Date();
  const hm = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? hm : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) + " " + hm;
}

// ---------- Régie ----------
function renderRegie() {
  const c = data.counts, s = data.settings;
  $("#counts").innerHTML = `
    <span class="chip ${c.inscrits >= s.cap ? "warn" : "ok"}">${c.inscrits}/${s.cap} inscrites</span>
    ${c.attente ? `<span class="chip warn">${c.attente} en attente</span>` : ""}
    ${c.ajouts ? `<span class="chip info">${c.ajouts} ajout${c.ajouts > 1 ? "s" : ""}</span>` : ""}
    ${s.checkin_open ? `<span class="chip">${c.presents} présente${c.presents > 1 ? "s" : ""}</span>` : ""}`;
  renderList();
  renderThemes();
  renderStage();
}

function matches(g) {
  if (filter === "present" && !g.present) return false;
  if (filter === "verify" && g.track === "ok") return false;
  if (filter === "attente" && g.status !== "attente") return false;
  if (filter === "ajout" && g.status !== "ajout") return false;
  if (filter === "passe" && g.state !== "passe") return false;
  if (query) {
    const hay = (g.name + " " + g.title + " " + g.artist + " " + g.code).toLowerCase();
    if (!hay.includes(query)) return false;
  }
  return true;
}

function badges(g) {
  const t = themeOf(g.theme);
  const out = [themeChip(t.name, t.color), `<span class="chip">${g.size} 🎤</span>`];
  if (g.status === "attente") out.push(`<span class="chip warn">Attente n°${g.wait_rank}</span>`);
  if (g.status === "ajout") out.push(`<span class="chip info">Ajout sur place</span>`);
  out.push(`<span class="chip ${g.track === "ok" ? "ok" : g.track === "a_changer" ? "bad" : "warn"}">${TRACK_LABEL[g.track]}</span>`);
  if (g.present) out.push(`<span class="chip ok">Présente</span>`);
  if (g.state === "scene") out.push(`<span class="chip bad">Sur scène</span>`);
  if (g.state === "file") out.push(`<span class="chip warn">Se prépare</span>`);
  if (g.state === "passe") out.push(`<span class="chip">Passée ✓</span>`);
  return out.join("");
}

function itemHtml(g, fresh) {
  const themes = data.settings.themes.filter((t) => !t.joker);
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
      ${g.present ? `<button class="btn sm ghost" data-act="absent_flag" data-id="${g.id}">Marquer absente</button>` : `<button class="btn sm ghost" data-act="present" data-id="${g.id}">Marquer présente</button>`}
      ${g.state === "libre" ? `<button class="btn sm pink" data-act="queue" data-id="${g.id}">📣 Appeler maintenant</button>` : ""}
      ${g.state === "passe" ? `<button class="btn sm ghost" data-act="unpass" data-id="${g.id}">Remettre (n'a pas chanté)</button>` : ""}
      <select data-act="theme" data-id="${g.id}" title="Thème">${themes.map((t) => `<option value="${esc(t.id)}"${t.id === g.theme ? " selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
      <select data-act="status" data-id="${g.id}" title="Statut">${["inscrit", "attente", "ajout"].map((v) => `<option value="${v}"${v === g.status ? " selected" : ""}>${STATUS_LABEL[v]}</option>`).join("")}</select>
      <button class="btn sm red" data-act="delete" data-id="${g.id}">Supprimer</button>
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
    if (f === "passe") return g.state === "passe"; return true; }).length;
  $$("#filters .f").forEach((b) => { b.innerHTML = b.textContent.replace(/\s*\d+$/, "") + `<span class="n">${n(b.dataset.f)}</span>`; });

  const shown = gs.filter(matches);
  const freshIds = new Set(gs.filter((g) => !seenIds.has(g.id)).map((g) => g.id));
  const html = shown.length
    ? shown.map((g) => itemHtml(g, freshIds.has(g.id))).join("")
    : `<div class="empty">${gs.length ? "Aucune équipe pour ce filtre." : "Pas encore d'inscription. Elles apparaîtront ici en direct."}</div>`;
  if (html !== lastListHtml || freshIds.size) {
    $("#list").innerHTML = html;
    lastListHtml = html;
    if (freshIds.size && !first) toast(freshIds.size > 1 ? `${freshIds.size} nouvelles inscriptions` : `Nouvelle inscription : ${gs.find((g) => freshIds.has(g.id)).name}`);
  }
  freshIds.forEach((id) => seenIds.add(id));
}

function renderThemes() {
  const p = data.pool, s = data.settings;
  let note = "";
  if (!s.checkin_open) note = "Avant la soirée : chaque case affiche le nombre d'équipes inscrites dans ce thème. Les boutons s'activeront le 15, quand tu passeras en mode soirée et que les équipes confirmeront leur présence.";
  else if (!p.total) note = "Personne de présent en attente pour l'instant.";
  else note = `${p.total} équipe${p.total > 1 ? "s" : ""} présente${p.total > 1 ? "s" : ""} dans la roue.`;
  if (p.auto === "attente") note += " Plus aucun inscrit en attente : la roue tire maintenant dans la liste d'attente.";
  if (p.auto === "ajout") note += " Plus personne en liste d'attente : la roue tire maintenant dans les ajouts sur place.";
  $("#pool-note").textContent = note;
  const html = s.themes.map((t) => {
    const cnt = t.joker ? p.total : (p.by_theme[t.id] || 0);
    const reg = data.groups.filter((g) => g.state !== "passe" && (t.joker || g.theme === t.id)).length;
    let label;
    if (!s.checkin_open) label = `${reg} inscrite${reg > 1 ? "s" : ""}`;
    else if (cnt) label = `${cnt} présente${cnt > 1 ? "s" : ""} · ${reg} inscrite${reg > 1 ? "s" : ""}`;
    else label = reg ? `0 présente sur ${reg} : relance` : "vide : relance";
    return `<button class="tbtn${t.joker ? " joker" : ""}" style="--c:${esc(t.color)}" data-pick="${esc(t.id)}"${cnt ? "" : " disabled"}>${esc(t.name)}<span class="cnt">${label}</span></button>`;
  }).join("");
  if ($("#themes").innerHTML !== html) $("#themes").innerHTML = html;
}

function renderStage() {
  const gs = data.groups;
  const scene = gs.find((g) => g.state === "scene");
  const queue = gs.filter((g) => g.state === "file").sort((a, b) => a.queue_pos - b.queue_pos);
  const pickedLine = (g) => {
    if (!g.picked_theme) return `<span class="chip">Appelée à la main</span>`;
    const pt = themeOf(g.picked_theme);
    return `<span class="chip">🎡 Roue : ${esc(pt.name)}</span>`;
  };
  let sc;
  if (scene) {
    const t = themeOf(scene.theme);
    sc = `<div class="stage-card pop">
      <div class="nm">${esc(scene.name)}</div>
      <div class="sg"><strong>${esc(scene.title)}</strong> — ${esc(scene.artist)}</div>
      <div class="meta">${themeChip(t.name, t.color)}<span class="chip">${scene.size} 🎤</span>${pickedLine(scene)}<span class="chip ${scene.track === "ok" ? "ok" : "warn"}">${TRACK_LABEL[scene.track]}</span></div>
      ${scene.costume ? `<div class="small muted" style="margin-top:8px">👗 ${esc(scene.costume)}</div>` : ""}
      <div class="btns"><button class="btn green" style="padding:14px 22px;font-size:17px" data-act="next">✅ Terminé · équipe suivante</button><button class="btn sm red" data-act="absent" data-id="${scene.id}">Absente</button></div>
    </div>`;
  } else if (queue.length) {
    sc = `<div class="empty">Personne sur scène.<br><br><button class="btn green" data-act="next">Faire monter l'équipe suivante</button></div>`;
  } else {
    sc = `<div class="empty">Personne sur scène. Tourne la roue et choisis le thème !</div>`;
  }
  const prep = [0, 1].map((i) => {
    const g = queue[i];
    if (!g) return `<div class="empty" style="padding:14px">${i === 0 ? "Tourne la roue pour appeler la prochaine équipe" : "Encore un tour de roue pour avoir 2 équipes prêtes"}</div>`;
    const t = themeOf(g.theme);
    return `<div class="prep-card pop"><div class="rank">${i + 1}</div>
      <div class="nm">${esc(g.name)} <span class="small muted">· ${g.size} 🎤</span></div>
      <div class="sg">${esc(g.title)} — ${esc(g.artist)} · ${esc(t.name)}</div>
      <div class="btns"><button class="btn sm ghost" data-act="unqueue" data-id="${g.id}">Remettre dans la roue</button><button class="btn sm red" data-act="absent" data-id="${g.id}">Absente</button></div></div>`;
  }).join("");
  const more = queue.slice(2);
  const key = JSON.stringify([scene && [scene.id, scene.track], queue.map((g) => g.id)]);
  if ($("#scene").dataset.key !== key) {
    $("#scene").dataset.key = key;
    $("#scene").innerHTML = sc;
    $("#prep").innerHTML = prep;
    $("#more").innerHTML = more.length ? `Ensuite dans la file : ${more.map((g) => `<strong>${esc(g.name)}</strong>`).join(", ")}` : "";
  }
}

// ---------- Actions ----------
document.addEventListener("click", async (e) => {
  const pick = e.target.closest("[data-pick]");
  if (pick) return doPick(pick.dataset.pick, pick);
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  e.preventDefault();
  const id = Number(b.dataset.id);
  const act = b.dataset.act;
  const g = data.groups.find((x) => x.id === id);
  try {
    if (act === "next") { await A("/api/admin/next", { method: "POST" }); }
    else if (act === "track_ok") await A(`/api/admin/group/${id}`, { method: "POST", body: { action: "track", value: "ok" } });
    else if (act === "track_reset") await A(`/api/admin/group/${id}`, { method: "POST", body: { action: "track", value: "a_verifier" } });
    else if (act === "track_bad") {
      const note = prompt(`Pourquoi « ${g.title} » doit changer ? (l'équipe verra ce message)`, "Pas trouvée en version karaoké");
      if (note === null) return;
      await A(`/api/admin/group/${id}`, { method: "POST", body: { action: "track", value: "a_changer", note } });
    }
    else if (act === "present") await A(`/api/admin/group/${id}`, { method: "POST", body: { action: "present", value: true } });
    else if (act === "absent_flag") await A(`/api/admin/group/${id}`, { method: "POST", body: { action: "present", value: false } });
    else if (act === "queue") await A(`/api/admin/group/${id}`, { method: "POST", body: { action: "queue" } });
    else if (act === "unqueue") await A(`/api/admin/group/${id}`, { method: "POST", body: { action: "unqueue" } });
    else if (act === "unpass") await A(`/api/admin/group/${id}`, { method: "POST", body: { action: "unpass" } });
    else if (act === "absent") {
      if (!confirm(`${g.name} n'est pas là ? Elle sort de la file (elle pourra être retirée si elle confirme à nouveau sa présence).`)) return;
      await A(`/api/admin/group/${id}`, { method: "POST", body: { action: "absent" } });
    }
    else if (act === "delete") {
      if (!confirm(`Supprimer définitivement « ${g.name} » ?`)) return;
      await A(`/api/admin/group/${id}`, { method: "POST", body: { action: "delete" } });
      openIds.delete(id);
    }
    else return;
    await loadData();
  } catch (err) { toast(err.message, true); }
});

document.addEventListener("change", async (e) => {
  const sel = e.target.closest("select[data-act]");
  if (!sel) return;
  try {
    await A(`/api/admin/group/${sel.dataset.id}`, { method: "POST", body: { action: sel.dataset.act, value: sel.value } });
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

async function doPick(themeId, btn) {
  btn.disabled = true;
  try {
    const r = await A("/api/admin/pick", { method: "POST", body: { theme: themeId } });
    const t = themeOf(themeId);
    const box = $("#picked");
    box.className = "picked";
    box.innerHTML = `<div class="notice ok pop"><span class="small muted">🎡 ${esc(t.name)} →</span><div class="display" style="font-size:34px;line-height:1">${esc(r.picked.name)}</div></div>`;
    clearTimeout(box._t);
    box._t = setTimeout(() => box.classList.add("hidden"), 9000);
    await loadData();
  } catch (err) { toast(err.message, true); btn.disabled = false; }
}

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
  if (currentTab === "reglages") fillSettings(); else { lastListHtml = ""; $("#scene").dataset.key = ""; renderRegie(); }
}));

// ---------- Réglages ----------
function fillSettings() {
  const s = data.settings;
  $$("[data-set]").forEach((i) => { i.checked = !!s[i.dataset.set]; });
  $("#s-title").value = s.title; $("#s-place").value = s.place; $("#s-date").value = s.date_text;
  $("#s-cap").value = s.cap; $("#s-max").value = s.max_size;
  themeDraft = s.themes.map((t) => ({ ...t }));
  renderThemeEditor();
  $("#s-url").value = s.public_url || "";
  renderShare();
}
function renderShare() {
  const link = data.settings.public_url || location.origin + "/";
  $("#share-link").value = link;
  $("#share-qr").innerHTML = qrSvg(link, 5);
}
$("#save-url").addEventListener("click", async () => {
  try {
    await A("/api/admin/settings", { method: "POST", body: { public_url: $("#s-url").value.trim() } });
    await loadData();
    renderShare();
    toast("Adresse enregistrée : le QR code est à jour");
  } catch (err) { toast(err.message, true); }
});
$$("[data-set]").forEach((i) => i.addEventListener("change", async () => {
  try {
    await A("/api/admin/settings", { method: "POST", body: { [i.dataset.set]: i.checked } });
    toast(i.checked ? "Activé" : "Désactivé");
    await loadData();
  } catch (err) { toast(err.message, true); i.checked = !i.checked; }
}));
$("#save-infos").addEventListener("click", async () => {
  try {
    await A("/api/admin/settings", { method: "POST", body: {
      title: $("#s-title").value, place: $("#s-place").value, date_text: $("#s-date").value,
      cap: Number($("#s-cap").value), max_size: Number($("#s-max").value) } });
    toast("Enregistré");
    await loadData();
  } catch (err) { toast(err.message, true); }
});

function renderThemeEditor() {
  $("#theme-editor").innerHTML = themeDraft.map((t, i) => `<div class="te-row" data-i="${i}">
    <input type="color" value="${esc(t.color)}" data-k="color">
    <input value="${esc(t.name)}" maxlength="40" data-k="name">
    <label class="jk"><input type="checkbox" data-k="joker"${t.joker ? " checked" : ""}>Joker</label>
    <button class="iconbtn" data-move="-1" title="Monter">↑</button>
    <button class="iconbtn" data-move="1" title="Descendre">↓</button>
    <button class="iconbtn" data-del title="Retirer">✕</button></div>`).join("");
}
$("#theme-editor").addEventListener("input", (e) => {
  const row = e.target.closest(".te-row"); if (!row) return;
  const t = themeDraft[Number(row.dataset.i)], k = e.target.dataset.k;
  if (k === "joker") t.joker = e.target.checked; else if (k) t[k] = e.target.value;
});
$("#theme-editor").addEventListener("click", (e) => {
  const row = e.target.closest(".te-row"); if (!row) return;
  const i = Number(row.dataset.i);
  if (e.target.closest("[data-del]")) { themeDraft.splice(i, 1); renderThemeEditor(); }
  const mv = e.target.closest("[data-move]");
  if (mv) {
    const j = i + Number(mv.dataset.move);
    if (j < 0 || j >= themeDraft.length) return;
    [themeDraft[i], themeDraft[j]] = [themeDraft[j], themeDraft[i]];
    renderThemeEditor();
  }
});
$("#add-theme").addEventListener("click", () => {
  const colors = ["#8b5cf6", "#06b6d4", "#3b82f6", "#f97316", "#ef4444", "#22c55e", "#ff3d8b", "#facc15", "#14b8a6", "#a855f7"];
  themeDraft.push({ name: "Nouveau thème", color: colors[themeDraft.length % colors.length] });
  renderThemeEditor();
  const inputs = $$('#theme-editor input[data-k="name"]');
  inputs[inputs.length - 1].select();
});
$("#save-themes").addEventListener("click", async () => {
  try {
    const r = await A("/api/admin/themes", { method: "POST", body: { themes: themeDraft } });
    themeDraft = r.themes.map((t) => ({ ...t }));
    renderThemeEditor();
    toast("Thèmes enregistrés");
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
    const r = await A("/api/admin/password", { method: "POST", body: { password: $("#new-pw").value } });
    token = r.token; localStorage.setItem("rk_admin", token); $("#new-pw").value = ""; toast("Mot de passe changé");
  } catch (err) { toast(err.message, true); }
});
$("#reset").addEventListener("click", async () => {
  if (!confirm("Effacer toutes les inscriptions ? C'est définitif.")) return;
  try {
    await A("/api/admin/reset", { method: "POST", body: { confirm: $("#reset-confirm").value.trim() } });
    $("#reset-confirm").value = ""; toast("Inscriptions effacées"); seenIds = null; await loadData();
  } catch (err) { toast(err.message, true); }
});

start();
