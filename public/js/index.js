$("#star").innerHTML = STAR_SVG;
let settings = null;

async function load() {
  try {
    settings = await api("/api/public");
  } catch (e) {
    $("#loading").textContent = e.message;
    return;
  }
  // Déjà dans le jeu sur ce téléphone : on propose de retrouver sa page
  const code = localStorage.getItem("rk_code");
  let mine = null;
  if (code) {
    try { mine = (await api("/api/group/" + code)).group; }
    catch (e) { if (e.status === 404) localStorage.removeItem("rk_code"); }
  }
  $("#loading").classList.add("hidden");
  $("#title").textContent = settings.title;
  document.title = settings.title;
  $("#place").textContent = settings.place;
  $("#date").textContent = settings.date_text;
  $("#perk").textContent = settings.costume_perk ? "🎁 " + settings.costume_perk : "";
  $("#size").innerHTML = Array.from({ length: Math.max(0, settings.max_size - 1) }, (_, i) => `<option value="${i + 2}">${i + 2}</option>`).join("");
  $(".seg").classList.toggle("hidden", settings.max_size < 2);
  if (mine) {
    $("#mine").innerHTML = `Tu joues déjà sous le nom <strong>${esc(mine.name)}</strong>.<a class="btn block" style="margin-top:10px" href="/g/${esc(code)}">Voir où j'en suis</a>`;
    $("#mine").classList.remove("hidden");
  }
  $("#signup").classList.toggle("hidden", !settings.open || !!mine);
  $("#before").classList.toggle("hidden", settings.open);
  $("#how").classList.remove("hidden");
  $("#songs").classList.toggle("hidden", !settings.songs.length);
  $("#songs-n").textContent = settings.songs.length ? `(${settings.songs.length})` : "";
  $("#songlist").innerHTML = songsHtml(settings.songs);
}
$("#songq").addEventListener("input", () => { $("#songlist").innerHTML = songsHtml(settings.songs, $("#songq").value); });

const isTeam = () => $('input[name="mode"]:checked').value === "team";
$$('input[name="mode"]').forEach((r) => r.addEventListener("change", () => {
  $("#name-label").textContent = isTeam() ? "Le nom de votre équipe" : "Ton prénom";
  $("#name").placeholder = isTeam() ? "Ex : Les Divas du 19e" : "";
  $("#size-wrap").classList.toggle("hidden", !isTeam());
}));

$("#form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#submit");
  btn.disabled = true;
  try {
    const r = await api("/api/register", { method: "POST", body: {
      name: $("#name").value, size: isTeam() ? Number($("#size").value) : 1,
      costumed: $("#costumed").checked, website: $("#website").value } });
    localStorage.setItem("rk_code", r.code);
    location.href = "/g/" + r.code;
  } catch (err) {
    toast(err.message, true);
    btn.disabled = false;
  }
});

load();
