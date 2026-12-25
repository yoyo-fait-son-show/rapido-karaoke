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
  const c = data.counts;
  $("#closed-bar").classList.toggle("hidden", data.settings.open);
  $("#counts").innerHTML = `
    <span class="chip ok">${plural(c.total, "joueur")}</span>
    ${c.equipes ? `<span class="chip">${plural(c.equipes, "équipe")}</span>` : ""}
    ${c.deguises ? `<span class="chip warn">⭐ ${plural(c.deguises, "déguisé")}</span>` : ""}
    ${c.passes ? `<span class="chip">${c.passes} ont chanté</span>` : ""}`;
  renderList();
  renderDuel();
  renderStage();
}

const FILTERS = {
  all: () => true,
  libre: (g) => g.present && g.state === "libre",
  equipe: (g) => g.size > 1,
  costumed: (g) => g.costumed,
  absent: (g) => !g.present,
  passe: (g) => g.state === "passe",
};

function badges(g) {
  const out = [`<span class="chip">${sizeLabel(g.size)}</span>`];
  if (g.costumed) out.push(`<span class="chip warn">⭐ Déguisé</span>`);
  if (!g.present) out.push(`<span class="chip bad">Absent</span>`);
  if (g.state === "duel") out.push(`<span class="chip bad">⚔️ En duel</span>`);
  if (g.state === "scene") out.push(`<span class="chip bad">🎤 Sur scène</span>`);
  if (g.state === "file") out.push(`<span class="chip warn">🏆 Place gagnée</span>`);
  if (g.state === "passe") out.push(`<span class="chip">A chanté ✓</span>`);
  if (g.duels_lost && g.state !== "passe") out.push(`<span class="chip">${g.duels_lost} duel${g.duels_lost > 1 ? "s" : ""} perdu${g.duels_lost > 1 ? "s" : ""}</span>`);
  return out.join("");
}

function itemHtml(g, fresh) {
  const free = g.state === "libre";
  return `<details class="item${fresh ? " fresh" : ""}" data-id="${g.id}"${openIds.has(g.id) ? " open" : ""}>
    <summary>
      <span class="nm">${esc(g.name)}</span><span class="time">${fmtTime(g.created_at)}</span>
      ${g.title ? `<span class="sg"><strong>${esc(g.title)}</strong> — ${esc(g.artist)}</span>` : ""}
      <span class="bd">${badges(g)}</span>
    </summary>
    <div class="actions">
      ${g.costumed ? `<button class="btn sm ghost" data-act="uncostume" data-id="${g.id}">Retirer ⭐</button>` : `<button class="btn sm" data-act="costume" data-id="${g.id}">⭐ Déguisé</button>`}
      ${free ? (g.present ? `<button class="btn sm ghost" data-act="absent_flag" data-id="${g.id}">Marquer absent</button>` : `<button class="btn sm green" data-act="present" data-id="${g.id}">Remettre dans le tirage</button>`) : ""}
      ${free ? `<button class="btn sm pink" data-act="queue" data-id="${g.id}">🏆 Place d'office</button>` : ""}
      ${g.state === "passe" ? `<button class="btn sm ghost" data-act="unpass" data-id="${g.id}">Remettre dans le tirage</button>` : ""}
      ${g.state !== "duel" ? `<button class="btn sm red" data-act="delete" data-id="${g.id}">Supprimer</button>` : ""}
    </div>
  </details>`;
}

function renderList() {
  const gs = data.groups;
  const first = seenIds === null;
  if (first) seenIds = new Set(gs.map((g) => g.id));
  $$("#filters .f").forEach((b) => {
    b.dataset.label ||= b.textContent;
    b.innerHTML = b.dataset.label + `<span class="n">${gs.filter(FILTERS[b.dataset.f]).length}</span>`;
  });
  const shown = gs.filter((g) => FILTERS[filter](g) && (!query || (g.name + " " + g.title + " " + g.artist).toLowerCase().includes(query)));
  const freshIds = new Set(gs.filter((g) => !seenIds.has(g.id)).map((g) => g.id));
  const html = shown.length
    ? shown.map((g) => itemHtml(g, freshIds.has(g.id))).join("")
    : `<div class="empty">${gs.length ? "Personne pour ce filtre." : "Personne pour l'instant. Les joueurs apparaîtront ici dès qu'ils scannent."}</div>`;
  if (html !== lastListHtml) {
    $("#list").innerHTML = html;
    lastListHtml = html;
  }
  freshIds.forEach((id) => seenIds.add(id));
}

// ----- Panneau duel -----
function duelistCard(d) {
  if (!d) return `<div class="duelist empty">—</div>`;
  return `<div class="duelist">
    <div class="nm">${esc(d.name)}</div>
    <div class="meta"><span class="chip">${sizeLabel(d.size)}</span>${d.costumed ? `<span class="chip warn">⭐ Déguisé</span>` : ""}${d.duels_lost ? `<span class="chip">revanche</span>` : ""}</div>
    <button class="btn green block" data-act="duel_win" data-id="${d.id}">🏆 Gagne</button>
    <button class="btn sm ghost block" data-act="duel_replace" data-id="${d.id}" style="margin-top:6px">Absent, remplacer</button>
  </div>`;
}
function renderDuel() {
  const p = data.pool, s = data.settings, d = data.duel;
  $("#pool-note").textContent = d
    ? (s.show_defi ? "Choisis le défi, il s'affiche sur le grand écran." : "Choisis ton défi : toi seul le vois.") + " Puis touche le gagnant."
    : `${plural(p.total, "joueur")} dans le tirage${p.costumed ? `, dont ${plural(p.costumed, "déguisé")} (2 fois plus de chances)` : ""}.`;
  let html;
  if (!d) {
    html = `<button class="btn pink block xl" data-act="duel_start"${p.total >= 2 ? "" : " disabled"}>⚔️ Lancer un duel</button>
      ${p.total === 1 ? `<p class="small muted" style="margin:8px 0 0">Il ne reste qu'un joueur : utilise « 🏆 Place d'office » dans sa fiche.</p>` : ""}`;
  } else {
    const eps = s.epreuves.map((e) => `<button class="tbtn${d.epreuve && d.epreuve.id === e.id ? " on" : ""}" style="--c:${esc(e.color)}" data-ep="${esc(e.id)}">${esc(e.name)}</button>`).join("");
    html = `<div class="duel-grid pop">${duelistCard(d.a)}<div class="vs">VS</div>${duelistCard(d.b)}</div>
      <div class="small muted" style="margin:12px 0 6px">Défi : ${d.epreuve ? `<strong class="gold">${esc(d.epreuve.name)}</strong>` : "<em>pas encore choisi</em>"}</div>
      <div class="theme-grid">${eps}</div>
      ${d.epreuve && d.epreuve.rule ? `<p class="small" style="margin:10px 0 0">${esc(d.epreuve.rule)}</p>` : ""}
      <button class="btn sm red" data-act="duel_cancel" style="margin-top:12px">Annuler le duel</button>`;
  }
  const key = JSON.stringify([d, p.total, s.epreuves]);
  if ($("#duel").dataset.key !== key) { $("#duel").dataset.key = key; $("#duel").innerHTML = html; }
}

const songLine = (g) => g.title ? `<strong>${esc(g.title)}</strong> — ${esc(g.artist)}` : `<em class="gold">Chanson à choisir</em>`;
function renderStage() {
  const gs = data.groups;
  const scene = gs.find((g) => g.state === "scene");
  const queue = gs.filter((g) => g.state === "file").sort((a, b) => a.queue_pos - b.queue_pos);
  const songBtn = (g) => `<button class="btn sm${g.title ? " ghost" : ""}" data-act="song" data-id="${g.id}">🎵 ${g.title ? "Changer" : "Choisir la chanson"}</button>`;
  let sc;
  if (scene) {
    const ep = data.settings.epreuves.find((x) => x.id === scene.picked_theme);
    sc = `<div class="stage-card pop">
      <div class="nm">${esc(scene.name)}</div>
      <div class="sg">${songLine(scene)}</div>
      <div class="meta"><span class="chip">${sizeLabel(scene.size)}</span>${scene.costumed ? `<span class="chip warn">⭐ Déguisé</span>` : ""}<span class="chip">🏆 ${ep ? esc(ep.name) : "Place d'office"}</span></div>
      <div class="btns">${songBtn(scene)}<button class="btn green" style="padding:14px 22px;font-size:17px" data-act="next"${scene.title ? "" : " disabled"}>✅ Chanson terminée</button><button class="btn sm red" data-act="absent" data-id="${scene.id}">Absent</button></div>
    </div>`;
  } else if (queue.length) {
    sc = `<div class="empty">Personne sur scène.<br><br><button class="btn green" data-act="next">Faire monter le prochain</button></div>`;
  } else {
    sc = `<div class="empty">Personne sur scène. Lance un duel pour que quelqu'un gagne sa place !</div>`;
  }
  const prep = queue.length
    ? queue.map((g, i) => `<div class="prep-card pop"><div class="rank">${i + 1}</div>
        <div class="nm">${esc(g.name)} <span class="small muted">· ${sizeLabel(g.size)}</span></div>
        <div class="sg">${songLine(g)}</div>
        <div class="btns">${songBtn(g)}<button class="btn sm ghost" data-act="unqueue" data-id="${g.id}">Remettre dans le tirage</button><button class="btn sm red" data-act="absent" data-id="${g.id}">Absent</button></div></div>`).join("")
    : `<div class="empty" style="padding:14px">Personne en attente. Pendant qu'une personne chante, tu peux déjà lancer le duel suivant.</div>`;
  const key = JSON.stringify([scene || null, queue]);
  if ($("#scene").dataset.key !== key) {
    $("#scene").dataset.key = key;
    $("#scene").innerHTML = sc;
    $("#prep").innerHTML = prep;
  }
}

// ----- Choisir la chanson depuis la régie -----
let songFor = null;
function openSongs(g) {
  songFor = g.id;
  $("#sd-name").textContent = g.name;
  $("#sd-q").value = $("#sd-title").value = $("#sd-artist").value = "";
  $("#sd-list").innerHTML = songsHtml(data.songs, "", true);
  $("#songdlg").showModal();
}
async function sendSong(title, artist) {
  try {
    await post(`/api/admin/group/${songFor}`, { action: "song", title, artist });
    $("#songdlg").close();
    toast(`🎵 ${title}`);
    await loadData();
  } catch (err) { $("#songdlg").close(); toast(err.message, true); }
}
$("#sd-q").addEventListener("input", () => { $("#sd-list").innerHTML = songsHtml(data.songs, $("#sd-q").value, true); });
$("#sd-list").addEventListener("click", (e) => {
  const b = e.target.closest("[data-song]");
  if (b) { const x = data.songs[Number(b.dataset.song)]; sendSong(x.title, x.artist); }
});
$("#sd-free").addEventListener("click", () => { const t = $("#sd-title").value.trim(); if (t) sendSong(t, $("#sd-artist").value.trim()); });
$("#sd-close").addEventListener("click", () => $("#songdlg").close());

$("#open-game").addEventListener("click", async () => {
  try { await post("/api/admin/settings", { open: true }); toast("Le jeu est ouvert !"); await loadData(); }
  catch (err) { toast(err.message, true); }
});
$("#addform").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await post("/api/admin/add", { name: $("#add-name").value, size: Number($("#add-size").value) || 1 });
    $("#add-name").value = ""; $("#add-size").value = 1;
    toast("Ajouté au tirage");
    await loadData();
  } catch (err) { toast(err.message, true); }
});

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
    else if (act === "song") return openSongs(g);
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
      if (!confirm(`${g.name} n'est pas là ? Il sort du tirage (il pourra revenir depuis son téléphone).`)) return;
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
  $("#s-max").value = s.max_size; $("#s-perk").value = s.costume_perk || "";
  epDraft = s.epreuves.map((t) => ({ ...t }));
  renderEpEditor();
  $("#s-songs").value = data.songs.map((x) => `${x.title} - ${x.artist}`).join("\n");
  $("#songs-count").textContent = `(${data.songs.length})`;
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
      max_size: Number($("#s-max").value), costume_perk: $("#s-perk").value });
    toast("Enregistré");
    await loadData();
  } catch (err) { toast(err.message, true); }
});

function renderEpEditor() {
  $("#theme-editor").innerHTML = epDraft.map((t, i) => `<div class="te-row" data-i="${i}">
    <input type="color" value="${esc(t.color)}" data-k="color">
    <input value="${esc(t.name)}" maxlength="40" data-k="name" aria-label="Nom du défi">
    <button class="iconbtn" data-move="-1" title="Monter">↑</button>
    <button class="iconbtn" data-move="1" title="Descendre">↓</button>
    <button class="iconbtn" data-del title="Retirer">✕</button>
    <input class="te-rule" value="${esc(t.rule || "")}" maxlength="140" data-k="rule" placeholder="La règle en une phrase" aria-label="Règle"></div>`).join("");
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
  epDraft.push({ name: "Nouveau défi", rule: "", color: colors[epDraft.length % colors.length] });
  renderEpEditor();
  const inputs = $$('#theme-editor input[data-k="name"]');
  inputs[inputs.length - 1].select();
});
$("#save-themes").addEventListener("click", async () => {
  try {
    const r = await post("/api/admin/epreuves", { epreuves: epDraft });
    epDraft = r.epreuves.map((t) => ({ ...t }));
    renderEpEditor();
    toast("Défis enregistrés");
    await loadData();
  } catch (err) { toast(err.message, true); }
});

$("#save-songs").addEventListener("click", async () => {
  try {
    const r = await post("/api/admin/songs", { text: $("#s-songs").value });
    toast(`${r.count} chansons enregistrées`);
    $("#songs-count").textContent = `(${r.count})`;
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
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "karaoke-soiree.csv"; a.click();
  } catch (err) { toast(err.message, true); }
});
$("#change-pw").addEventListener("click", async () => {
  try {
    const r = await post("/api/admin/password", { password: $("#new-pw").value });
    token = r.token; localStorage.setItem("rk_admin", token); $("#new-pw").value = ""; toast("Mot de passe changé");
  } catch (err) { toast(err.message, true); }
});
$("#reset").addEventListener("click", async () => {
  if (!confirm("Effacer tous les joueurs ? C'est définitif.")) return;
  try {
    await post("/api/admin/reset", { confirm: $("#reset-confirm").value.trim() });
    $("#reset-confirm").value = ""; toast("Joueurs effacés"); seenIds = null; await loadData();
  } catch (err) { toast(err.message, true); }
});

start();
