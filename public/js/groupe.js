$("#star").innerHTML = STAR_SVG;
const code = (location.pathname.split("/")[2] || "").toUpperCase();
let data = null;
let lastKey = "";
let query = "";

async function load() {
  let d;
  try {
    d = await api("/api/group/" + code);
  } catch (e) {
    if (e.status === 404) {
      if (localStorage.getItem("rk_code") === code) localStorage.removeItem("rk_code");
      $("#app").classList.add("hidden");
      $("#loading").classList.remove("hidden");
      $("#loading").innerHTML = `Ce nom n'est plus dans le jeu.<br><br><a class="btn" href="/">Rejouer</a>`;
      clearInterval(timer);
    } else if (!data) $("#loading").textContent = e.message;
    return;
  }
  data = d;
  localStorage.setItem("rk_code", code);
  $("#loading").classList.add("hidden");
  $("#title").textContent = d.settings.title;
  $("#date").textContent = d.settings.place + " · " + d.settings.date_text;
  const key = JSON.stringify(d);
  if (key !== lastKey) { lastKey = key; render(); }
}

function stateBlock(g, s) {
  const box = (cls, title, text) => `<div class="notice ${cls} pop"><div class="big-state">${title}</div><p style="margin:6px 0 0">${text}</p></div>`;
  if (g.state === "duel") return box("ok", `<span class="pink neon">Duel ! ⚔️</span>`,
    `Tu es tiré au sort${g.duel_with ? ` contre <strong>${esc(g.duel_with)}</strong>` : ""}. <strong>Viens vite devant la scène !</strong>${g.size > 1 ? " Envoyez un représentant." : ""}${g.duel_epreuve ? `<br><br>Défi : <strong>${esc(g.duel_epreuve.name)}</strong><br>${esc(g.duel_epreuve.rule || "")}` : ""}`);
  if (g.state === "scene") return box("ok", `<span class="pink neon">C'est à toi ! 🎤</span>`, g.title ? "Monte sur scène, la salle t'attend." : "Bravo ! Choisis vite ta chanson juste en dessous.");
  if (g.state === "file") return box("", `<span class="gold">Place gagnée ! 🏆</span>`,
    `${g.title ? "" : "<strong>Choisis ta chanson juste en dessous.</strong> "}Tu chantes ${g.queue_rank === 1 ? "juste après" : "en " + g.queue_rank + "ᵉ position"} : reste près de la scène.`);
  if (g.state === "passe") return box("ok", "Merci la star ⭐", "Tu as chanté. Profite de la suite, et garde ta voix pour le final tous ensemble !");
  if (!g.present) return `<div class="notice"><div class="big-state">Tu n'es plus dans le tirage</div><p style="margin:6px 0 12px">Tu n'étais pas là quand on t'a appelé.</p><button class="btn green block xl" data-act="back">Je suis là !</button></div>`;
  if (!s.open) return box("", "Le tirage est fermé", "Reste là pour le défilé des costumes et la chanson finale tous ensemble !");
  return box("ok", "Tu es dans le tirage ⚔️", (g.duels_lost ? "Duel perdu, mais ta revanche peut tomber à tout moment ! " : "") + "Reste dans le coin : tu peux être appelé en duel à tout moment. Regarde l'écran !");
}

function render() {
  const { group: g, settings: s, songs } = data;
  $("#app").classList.remove("hidden");
  $("#app").innerHTML = `
    ${stateBlock(g, s)}
    ${g.must_choose ? `<div class="card stack"><h2>Ta chanson</h2>
      <input id="songq" placeholder="Chercher un titre ou un artiste" autocomplete="off" aria-label="Chercher une chanson" value="${esc(query)}">
      <div id="songlist">${songsHtml(songs, query, true)}</div></div>` : ""}
    <div class="card stack">
      <div class="team">${esc(g.name)}</div>
      ${g.title ? `<div style="font-size:19px;font-weight:600">« ${esc(g.title)} » <span class="muted">— ${esc(g.artist)}</span></div>` : ""}
      <div class="meta"><span class="chip">${g.size === 1 ? "En solo" : "Équipe de " + g.size}</span>${g.costumed ? `<span class="chip warn">⭐ Déguisé</span>` : ""}</div>
      ${g.costumed && s.costume_perk ? `<p class="small gold" style="margin:0">🎁 ${esc(s.costume_perk)}</p>` : ""}
    </div>
    ${g.state === "libre" ? `<button class="btn ghost block" data-act="leave">Quitter le jeu</button>` : ""}
    <p class="center small"><a href="/">Règles et liste des chansons</a></p>`;
}

$("#app").addEventListener("input", (e) => {
  if (e.target.id !== "songq") return;
  query = e.target.value;
  $("#songlist").innerHTML = songsHtml(data.songs, query, true);
});
$("#app").addEventListener("click", async (e) => {
  const song = e.target.closest("[data-song]");
  const act = e.target.closest("[data-act]");
  try {
    if (song) {
      const x = data.songs[Number(song.dataset.song)];
      if (!confirm(`Tu chantes « ${x.title} » ?`)) return;
      await api(`/api/group/${code}/song`, { method: "POST", body: { i: x.i, title: x.title } });
      toast("C'est noté !");
    } else if (act && act.dataset.act === "back") {
      await api(`/api/group/${code}/back`, { method: "POST" });
      toast("Tu es de retour dans le tirage !");
    } else if (act && act.dataset.act === "leave") {
      if (!confirm("Quitter le jeu ? Tu sors du tirage.")) return;
      await api(`/api/group/${code}/leave`, { method: "POST" });
      localStorage.removeItem("rk_code");
      location.href = "/";
      return;
    } else return;
  } catch (err) { toast(err.message, true); }
  load();
});

// Mise à jour toutes les 15 s, seulement quand la page est à l'écran et que le joueur n'a pas fini
const timer = setInterval(() => { if (!document.hidden && data?.group.state !== "passe") load(); }, 15000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
load();
