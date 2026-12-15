// Outils partagés
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function api(path, { method = "GET", body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = "Bearer " + token;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, cache: "no-store" });
  } catch {
    throw Object.assign(new Error("Pas de connexion. Vérifie ton réseau et réessaie."), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Erreur " + res.status), { status: res.status });
  return data;
}

let toastTimer;
function toast(msg, bad = false) {
  let t = $(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.toggle("bad", bad);
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
}

function qrSvg(text, cell = 6) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: cell, margin: 2, scalable: true });
}

const STAR_SVG = `<svg class="star-logo" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="sg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff3b0"/><stop offset=".5" stop-color="#ffcf4a"/><stop offset="1" stop-color="#ff9f1c"/></linearGradient></defs><path fill="url(#sg)" d="M32 4l7.6 17.3 18.8 1.8-14.2 12.5 4.2 18.4L32 44.4 15.6 54l4.2-18.4L5.6 23.1l18.8-1.8z"/><circle cx="32" cy="31" r="5.5" fill="#1b1728"/><rect x="30.2" y="35" width="3.6" height="10" rx="1.8" fill="#1b1728"/></svg>`;

const STATUS_LABEL = { inscrit: "Inscrite", attente: "Liste d'attente", ajout: "Ajout sur place" };
const TRACK_LABEL = { a_verifier: "Piste à vérifier", ok: "Piste OK", a_changer: "À changer" };

function themeChip(name, color) {
  return `<span class="chip"><span class="dot" style="background:${esc(color)}"></span>${esc(name)}</span>`;
}
