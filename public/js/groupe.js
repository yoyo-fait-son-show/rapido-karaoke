$("#star").innerHTML = STAR_SVG;
const code = (location.pathname.split("/")[2] || "").toUpperCase();
const isNew = new URLSearchParams(location.search).has("nouveau");
let data = null;
let editing = false;
let timer = null;

async function load() {
  try {
    data = await api("/api/group/" + code);
  } catch (e) {
    $("#loading").innerHTML = `${esc(e.message)}<br><br><a href="/">Retour à l'accueil</a>`;
    if (e.status === 404 && localStorage.getItem("rk_code") === code) localStorage.removeItem("rk_code");
    return;
  }
  localStorage.setItem("rk_code", code);
  $("#loading").classList.add("hidden");
  $("#title").textContent = data.settings.title;
  $("#date").textContent = data.settings.place + " · " + data.settings.date_text;
  if (!editing) render();
  clearInterval(timer);
  if (data.settings.checkin_open) timer = setInterval(() => { if (!editing) load(); }, 15000);
}

function stateBlock(g, s) {
  if (g.state === "scene") return `<div class="notice ok pop"><div class="big-state pink neon">C'est à vous ! 🎤</div><p style="margin:6px 0 0">Montez sur scène, la salle vous attend.</p></div>`;
  if (g.state === "duel") return `<div class="notice ok pop"><div class="big-state pink neon">Duel ! ⚔️</div><p style="margin:6px 0 0">Vous êtes tirés au sort${g.duel_with ? ` contre <strong>${esc(g.duel_with)}</strong>` : ""}. Venez vite près de la scène gagner votre place !${g.duel_epreuve ? `<br>Épreuve : <strong>${esc(g.duel_epreuve)}</strong>` : ""}</p></div>`;
  if (g.state === "file") return `<div class="notice pop"><div class="big-state gold">Place gagnée ! 🏆</div><p style="margin:6px 0 0">Vous chantez <strong>${g.queue_rank === 1 ? "juste après" : "en " + g.queue_rank + "ᵉ position"}</strong>. Restez près de la scène.</p></div>`;
  if (g.state === "passe") return `<div class="notice ok"><div class="big-state">Merci les stars ⭐</div><p style="margin:6px 0 0">Vous avez chanté. Profitez de la suite de la soirée !</p></div>`;
  if (s.checkin_open) {
    if (!g.present) return `<div class="notice"><div class="big-state">Vous êtes arrivés ?</div><p style="margin:6px 0 12px">Confirmez votre présence pour entrer dans le tirage des duels.</p><button class="btn green block xl" id="checkin">On est là !</button></div>`;
    const lost = g.duels_lost ? `<p class="small" style="margin:8px 0 0">Duel perdu ${g.duels_lost > 1 ? g.duels_lost + " fois" : ""}… mais vous restez dans le tirage, votre revanche peut tomber à tout moment !</p>` : "";
    if (g.status === "ajout") return `<div class="notice ok"><div class="big-state">Vous êtes sur la liste du soir</div><p class="muted" style="margin:6px 0 0">Les ajouts entrent dans le tirage après les inscrits, s'il reste du temps. Restez dans le coin !</p>${lost}</div>`;
    return `<div class="notice ok"><div class="big-state">Vous êtes dans le tirage ⚔️</div><p class="muted" style="margin:6px 0 0">Restez dans le coin : vous pouvez être appelés en duel à tout moment. Gagnez-le et vous chantez votre chanson en entier !</p>${lost}</div>`;
  }
  if (g.status === "attente") return `<div class="notice"><div class="big-state gold">Liste d'attente n°${g.wait_rank}</div><p class="muted" style="margin:6px 0 0">Si une équipe se désiste, vous montez automatiquement. Le soir même, venez quand même : les absents laissent souvent leur place.</p></div>`;
  return `<div class="notice ok"><div class="big-state">Vous êtes inscrits ✨</div><p class="muted" style="margin:6px 0 0">Le soir du karaoké, ouvrez cette page en arrivant et confirmez votre présence. Ensuite, il faudra gagner votre place en duel pour chanter !</p>${s.costume_perk ? `<p class="small gold" style="margin:8px 0 0">⭐ Déguisés : ${esc(s.costume_perk)}</p>` : ""}</div>`;
}

function trackBlock(g) {
  if (g.track === "ok") return `<span class="chip ok">Chanson validée</span>`;
  if (g.track === "a_changer") return `<div class="notice bad"><strong>Cette chanson n'est pas dispo en karaoké.</strong> Choisis-en une autre ci-dessous.${g.track_note ? `<br><span class="small">Note de Yoyo : ${esc(g.track_note)}</span>` : ""}</div>`;
  return `<span class="chip warn">Chanson en cours de vérification</span>`;
}

function render() {
  const { group: g, settings: s } = data;
  const link = location.origin + "/g/" + g.code;
  $("#app").classList.remove("hidden");
  $("#app").innerHTML = `
    ${isNew ? `<div class="notice ok pop"><strong>Inscription enregistrée !</strong> Garde bien ce lien (capture d'écran ou favori) : c'est lui qui te permettra de confirmer votre présence le soir même.
      <div class="row" style="margin-top:10px"><button class="btn sm" id="share">Partager à mon équipe</button><button class="btn sm ghost" id="copy">Copier le lien</button></div></div>` : ""}
    ${stateBlock(g, s)}
    <div class="card stack">
      <div class="team">${esc(g.name)}</div>
      <div class="song">« ${esc(g.title)} » <span class="muted">— ${esc(g.artist)}</span></div>
      <div class="meta"><span class="chip">${g.size === 1 ? "En solo" : g.size + " chanteurs"}</span>${g.costumed ? `<span class="chip warn">⭐ Déguisé</span>` : ""}</div>
      ${g.costume ? `<p style="margin:0"><span class="muted">Déguisement :</span> ${esc(g.costume)}</p>` : `<p class="muted small" style="margin:0">Pas encore d'idée de déguisement ? Venez en hommage à votre chanson : défilé des déguisés en fin de soirée, et 2 fois plus de chances d'être tirés au sort !</p>`}
      <div>${trackBlock(g)}</div>
      ${g.can_edit && g.state === "libre" ? `<button class="btn ghost block" id="edit">Modifier</button>` : ""}
    </div>
    <div class="card" id="editcard" style="display:none"></div>
    <div class="card center stack">
      <div class="muted small">Code de votre équipe</div>
      <div class="codebox">${esc(g.code)}</div>
      <div style="max-width:150px;margin:0 auto;background:#fff;border-radius:10px;padding:6px">${qrSvg(link, 4)}</div>
      <div class="muted small">Montre ce QR à la régie si besoin.</div>
    </div>
    ${g.state === "libre" && !s.checkin_open ? `<button class="btn red block" id="cancel">Annuler notre inscription</button>` : ""}
    <p class="center small"><a href="/">Retour à l'accueil</a></p>`;

  const on = (id, fn) => { const el = $("#" + id); if (el) el.addEventListener("click", fn); };
  on("share", async () => {
    const text = `On chante au ${s.title} ! Notre inscription : ${link}`;
    if (navigator.share) { try { await navigator.share({ title: s.title, text, url: link }); } catch {} }
    else { await navigator.clipboard.writeText(link); toast("Lien copié"); }
  });
  on("copy", async () => { try { await navigator.clipboard.writeText(link); toast("Lien copié"); } catch { prompt("Copie ce lien :", link); } });
  on("checkin", async () => {
    try { await api(`/api/group/${code}/checkin`, { method: "POST" }); toast("C'est noté, vous êtes dans le tirage !"); load(); }
    catch (e) { toast(e.message, true); }
  });
  on("cancel", async () => {
    if (!confirm("Annuler votre inscription ? Votre place sera donnée à la liste d'attente.")) return;
    try { await api(`/api/group/${code}/cancel`, { method: "POST" }); localStorage.removeItem("rk_code"); location.href = "/"; }
    catch (e) { toast(e.message, true); }
  });
  on("edit", openEdit);
  if (g.track === "a_changer" && g.state === "libre") openEdit();
}

function openEdit() {
  const { group: g, settings: s } = data;
  editing = true;
  const card = $("#editcard");
  card.style.display = "";
  card.innerHTML = `<form class="stack" id="editform">
    <h3>Modifier l'inscription</h3>
    <div><label>Titre de la chanson</label><input id="e-title" maxlength="80" value="${esc(g.title)}"></div>
    <div><label>Artiste</label><input id="e-artist" maxlength="60" value="${esc(g.artist)}"></div>
    <div><label>Vous chantez à combien ?</label><select id="e-size">${Array.from({ length: s.max_size }, (_, i) => `<option value="${i + 1}"${i + 1 === g.size ? " selected" : ""}>${i === 0 ? "Seul·e" : (i + 1) + " (en équipe)"}</option>`).join("")}</select></div>
    <div><label>Déguisement</label><input id="e-costume" maxlength="140" value="${esc(g.costume)}"></div>
    <div><label>Téléphone ou e-mail <span class="muted">(facultatif)</span></label><input id="e-contact" maxlength="80" value="${esc(g.contact)}"></div>
    <div class="row"><button type="button" class="btn ghost" id="e-cancel">Annuler</button><button class="btn pink" type="submit">Enregistrer</button></div>
  </form>`;
  card.scrollIntoView({ behavior: "smooth", block: "start" });
  $("#e-cancel").onclick = () => { editing = false; card.style.display = "none"; };
  $("#editform").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(`/api/group/${code}/update`, { method: "POST", body: {
        title: $("#e-title").value, artist: $("#e-artist").value, size: $("#e-size").value,
        costume: $("#e-costume").value, contact: $("#e-contact").value } });
      editing = false;
      toast("Modifications enregistrées");
      load();
    } catch (err) { toast(err.message, true); }
  };
}

load();
