$("#star").innerHTML = STAR_SVG;
let settings = null;
let liteId = null;
let liteTimer = null;

async function load() {
  try {
    settings = await api("/api/public");
  } catch (e) {
    $("#loading").textContent = e.message;
    return;
  }
  $("#loading").classList.add("hidden");
  $("#title").textContent = settings.title;
  document.title = settings.title + " · Inscription";
  $("#place").textContent = settings.place;
  $("#date").textContent = settings.date_text;

  // Formulaire
  $("#size").innerHTML = Array.from({ length: settings.max_size }, (_, i) =>
    `<option value="${i + 1}">${i === 0 ? "Seul·e" : (i + 1) + " (en équipe)"}</option>`).join("");
  $("#perk").textContent = settings.costume_perk ? "🎁 " + settings.costume_perk : "";

  const code = localStorage.getItem("rk_code");
  if (code) {
    $("#mine").innerHTML = `Tu as déjà inscrit une équipe depuis ce téléphone. <a href="/g/${esc(code)}"><strong>Voir mon inscription →</strong></a>`;
    $("#mine").classList.remove("hidden");
  }

  const night = settings.checkin_open;
  $("#night").classList.toggle("hidden", !night);
  if (night) {
    $("#signup").classList.toggle("hidden", !settings.walkins_open);
    $("#walkin-head").classList.remove("hidden");
    $("#signup-head").classList.add("hidden");
    $("#submit").textContent = "Ajouter mon équipe";
    $("#closed").classList.add("hidden");
  } else {
    $("#signup").classList.toggle("hidden", !settings.inscriptions_open);
    $("#closed").classList.toggle("hidden", settings.inscriptions_open);
    const left = Math.max(0, settings.cap - settings.counts.inscrits);
    $("#places").innerHTML = left > 0
      ? `<span class="chip ok">${left} place${left > 1 ? "s" : ""} restante${left > 1 ? "s" : ""} sur ${settings.cap}</span>`
      : `<span class="chip warn">Complet : inscription en liste d'attente</span>`;
    if (left === 0) $("#submit").textContent = "M'inscrire en liste d'attente";
  }
}

$("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#submit");
  btn.disabled = true;
  try {
    const r = await api("/api/register", {
      method: "POST",
      body: {
        name: $("#name").value, size: $("#size").value,
        title: $("#songtitle").value, artist: $("#artist").value,
        costume: $("#costume").value, contact: $("#contact").value, website: $("#website").value,
      },
    });
    localStorage.setItem("rk_code", r.code);
    location.href = "/g/" + r.code + "?nouveau=1";
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
  }
});

// ----- Le soir : retrouver son équipe par le nom -----
let searchTimer;
$("#search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(search, 250);
});
async function search() {
  const q = $("#search").value.trim();
  if (q.length < 2) { $("#results").innerHTML = ""; return; }
  try {
    const { results } = await api("/api/find?q=" + encodeURIComponent(q));
    $("#results").innerHTML = results.length
      ? results.map((r) => `<div class="result"><strong>${esc(r.name)}</strong>${r.present
          ? `<button class="btn sm ghost" data-follow="${r.id}">Déjà là ✓</button>`
          : `<button class="btn sm green" data-checkin="${r.id}">On est là !</button>`}</div>`).join("")
      : `<p class="muted small">Aucune équipe à ce nom. Vérifie l'orthographe${settings.walkins_open ? ", ou ajoute ton équipe avec le formulaire juste en dessous" : ", ou va voir la régie"}.</p>`;
  } catch (e) { toast(e.message, true); }
}
$("#results").addEventListener("click", async (e) => {
  const c = e.target.closest("[data-checkin]");
  const f = e.target.closest("[data-follow]");
  if (c) {
    try {
      await api("/api/checkin-by-id", { method: "POST", body: { id: Number(c.dataset.checkin) } });
      toast("C'est noté, vous êtes dans le tirage !");
      follow(Number(c.dataset.checkin));
    } catch (err) { toast(err.message, true); }
  } else if (f) {
    follow(Number(f.dataset.follow));
  }
});

function follow(id) {
  liteId = id;
  $("#results").innerHTML = "";
  $("#search").value = "";
  localStorage.setItem("rk_follow", String(id));
  refreshLite();
  clearInterval(liteTimer);
  liteTimer = setInterval(refreshLite, 15000);
}
async function refreshLite() {
  if (!liteId) return;
  try {
    const s = await api("/api/status/" + liteId);
    const el = $("#lite");
    el.classList.remove("hidden");
    el.innerHTML = liteHtml(s);
  } catch { /* on réessaiera */ }
}
function liteHtml(s) {
  let state;
  if (s.state === "scene") state = `<div class="big-state pink neon">C'est à vous ! 🎤</div>`;
  else if (s.state === "file") state = `<div class="big-state gold">Préparez-vous !</div><p style="margin:6px 0 0">Vous passez en <strong>${s.queue_rank === 1 ? "prochain" : s.queue_rank + "ᵉ position"}</strong>. Rapprochez-vous de la scène.</p>`;
  else if (s.state === "passe") state = `<div class="big-state">Merci les stars ⭐</div>`;
  else if (s.state === "duel") state = `<div class="big-state pink neon">Duel ! ⚔️</div><p style="margin:6px 0 0">Vous êtes tirés au sort : venez vite près de la scène gagner votre place.</p>`;
  else if (s.present) state = `<div class="big-state">Vous êtes dans le tirage ⚔️</div><p class="muted" style="margin:6px 0 0">Restez dans le coin : vous pouvez être appelés en duel à tout moment.</p>`;
  else state = `<div class="big-state">Pas encore confirmés</div>`;
  return `<div class="notice ok pop"><div class="small muted">${esc(s.name)}</div>${state}<p class="small muted" style="margin:8px 0 0">Cette page se met à jour toute seule.</p></div>`;
}

const followed = Number(localStorage.getItem("rk_follow") || 0);
load().then(() => { if (followed && settings && settings.checkin_open) follow(followed); });
