// Rapido Karaoké — Worker Cloudflare + Durable Object SQLite
// Même base que rapido-quiz et rapido-artistes.
// Principe de la soirée : on s'inscrit avec sa chanson, puis le soir on GAGNE SA PLACE en duel
// (2 inscrits tirés au sort, la roue faite main choisit l'épreuve), et le gagnant chante sa chanson en entier.
import { DurableObject } from "cloudflare:workers";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const stub = env.KARAOKE.get(env.KARAOKE.idFromName("soiree"));
      return stub.fetch(request);
    }
    if (url.pathname.startsWith("/g/")) {
      // Page perso d'une équipe : /g/CODE
      return env.ASSETS.fetch(new Request(new URL("/groupe", url), request));
    }
    return env.ASSETS.fetch(request);
  },
};

// ---------- Réglages par défaut ----------
// Les cases de la roue faite main (modifiables dans l'admin)
const DEFAULT_EPREUVES = [
  { id: "intro-express", name: "Intro express", color: "#8b5cf6" },
  { id: "paroles", name: "Paroles à compléter", color: "#06b6d4" },
  { id: "mime", name: "Chanson mimée", color: "#3b82f6" },
  { id: "fredonne", name: "Fredonne-la", color: "#f97316" },
  { id: "quiz", name: "Quiz musical", color: "#ef4444" },
  { id: "danse", name: "Battle de danse", color: "#22c55e" },
  { id: "applaudimetre", name: "Applaudimètre", color: "#ff3d8b" },
  { id: "joker", name: "Joker", color: "#facc15" },
];

const OLD_DEFAULT_DATE = "Vendredi 15 janvier · 20h–22h";
const DEFAULTS = {
  title: "Karaoké XXL",
  place: "Boom Boom Villette",
  date_text: "Vendredi 15 janvier · 20h–23h",
  cap: 30,
  max_size: 6,
  inscriptions_open: true,
  checkin_open: false,
  walkins_open: false,
  include_waitlist: false,
  include_walkins: false,
  costume_perk: "",
  epreuves: DEFAULT_EPREUVES,
  duel: null,
};

const STATUS = ["inscrit", "attente", "ajout"];
const TRACK = ["a_verifier", "ok", "a_changer"];

// ---------- Outils ----------
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
const err = (message, status = 400) => json({ error: message }, status);

function clean(v, max) {
  return String(v ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
function normalize(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " et ")
    .replace(/\b(the|le|la|les|l)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "");
}
function randInt(n) {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % n;
}
// Tirage pondéré : les déguisés ont 2 fois plus de chances
function weightedPick(list) {
  const weights = list.map((g) => (g.costumed ? 2 : 1));
  let r = randInt(weights.reduce((a, b) => a + b, 0));
  for (let i = 0; i < list.length; i++) {
    if (r < weights[i]) return list[i];
    r -= weights[i];
  }
  return list[list.length - 1];
}
function randomCode() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sans 0/O/1/I/L
  let s = "";
  for (let i = 0; i < 6; i++) s += alphabet[randInt(alphabet.length)];
  return s;
}
function randomToken() {
  const a = new Uint8Array(32);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function slug(s) {
  return normalize(s).slice(0, 40) || "epreuve";
}

export class KaraokeDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        size INTEGER NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        song_key TEXT NOT NULL,
        theme TEXT NOT NULL DEFAULT '',
        costume TEXT NOT NULL DEFAULT '',
        contact TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        track TEXT NOT NULL DEFAULT 'a_verifier',
        track_note TEXT NOT NULL DEFAULT '',
        present INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'libre',
        queue_pos INTEGER,
        picked_theme TEXT,
        passed_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
    `);
    // Migration v2 (duels) : colonnes ajoutées sans toucher aux inscriptions existantes
    const cols = this.sql.exec("PRAGMA table_info(groups)").toArray().map((c) => c.name);
    if (!cols.includes("costumed")) this.sql.exec("ALTER TABLE groups ADD COLUMN costumed INTEGER NOT NULL DEFAULT 0");
    if (!cols.includes("duels_lost")) this.sql.exec("ALTER TABLE groups ADD COLUMN duels_lost INTEGER NOT NULL DEFAULT 0");
    const ver = this.sql.exec("SELECT v FROM settings WHERE k='schema_version'").toArray()[0];
    if (!ver || JSON.parse(ver.v) < 2) {
      // Anciennes valeurs par défaut enregistrées → nouvelles valeurs (les réglages personnalisés ne bougent pas)
      const cap = this.sql.exec("SELECT v FROM settings WHERE k='cap'").toArray()[0];
      if (cap && JSON.parse(cap.v) === 20) this.setSetting("cap", 30);
      const date = this.sql.exec("SELECT v FROM settings WHERE k='date_text'").toArray()[0];
      if (date && JSON.parse(date.v) === OLD_DEFAULT_DATE) this.setSetting("date_text", DEFAULTS.date_text);
      this.setSetting("schema_version", 2);
    }
  }

  // ---------- Réglages ----------
  getSettings() {
    const s = { ...DEFAULTS };
    for (const row of this.sql.exec("SELECT k, v FROM settings").toArray()) {
      try { s[row.k] = JSON.parse(row.v); } catch { /* ignore */ }
    }
    return s;
  }
  setSetting(k, v) {
    this.sql.exec("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v));
  }
  publicSettings(s) {
    return {
      title: s.title, place: s.place, date_text: s.date_text,
      cap: s.cap, max_size: s.max_size, costume_perk: s.costume_perk,
      inscriptions_open: s.inscriptions_open, checkin_open: s.checkin_open, walkins_open: s.walkins_open,
    };
  }

  // ---------- Équipes ----------
  allGroups() {
    return this.sql.exec("SELECT * FROM groups ORDER BY created_at DESC, id DESC").toArray();
  }
  groupBy(field, value) {
    return this.sql.exec(`SELECT * FROM groups WHERE ${field} = ?`, value).toArray()[0] || null;
  }
  counts() {
    const r = this.sql.exec(`SELECT
      SUM(status='inscrit') AS inscrits, SUM(status='attente') AS attente, SUM(status='ajout') AS ajouts,
      SUM(present=1) AS presents, SUM(costumed=1) AS deguises, SUM(state='passe') AS passes, COUNT(*) AS total FROM groups`).toArray()[0];
    for (const k in r) r[k] = r[k] || 0;
    return r;
  }
  waitRank(g) {
    if (g.status !== "attente") return null;
    return this.sql.exec("SELECT COUNT(*) AS n FROM groups WHERE status='attente' AND (created_at < ? OR (created_at = ? AND id < ?))",
      g.created_at, g.created_at, g.id).toArray()[0].n + 1;
  }
  queue() {
    return this.sql.exec("SELECT * FROM groups WHERE state='file' ORDER BY queue_pos ASC").toArray();
  }
  scene() {
    return this.sql.exec("SELECT * FROM groups WHERE state='scene' LIMIT 1").toArray()[0] || null;
  }
  songTaken(songKey, exceptId = 0) {
    return this.sql.exec("SELECT id FROM groups WHERE song_key = ? AND id != ?", songKey, exceptId).toArray().length > 0;
  }
  nameTaken(nameKey, exceptId = 0) {
    return this.sql.exec("SELECT id FROM groups WHERE name_key = ? AND id != ?", nameKey, exceptId).toArray().length > 0;
  }
  promoteWaitlist() {
    const s = this.getSettings();
    const { inscrits } = this.counts();
    const free = s.cap - inscrits;
    if (free <= 0) return;
    const rows = this.sql.exec("SELECT id FROM groups WHERE status='attente' ORDER BY created_at ASC, id ASC LIMIT ?", free).toArray();
    for (const r of rows) this.sql.exec("UPDATE groups SET status='inscrit' WHERE id=?", r.id);
  }

  // Vue d'une équipe pour sa page perso
  groupView(g, s) {
    const q = this.queue();
    const idx = q.findIndex((x) => x.id === g.id);
    const duel = this.duelView(s);
    return {
      code: g.code, name: g.name, size: g.size, title: g.title, artist: g.artist,
      costume: g.costume, contact: g.contact, status: g.status, wait_rank: this.waitRank(g),
      track: g.track, track_note: g.track_note, present: !!g.present, state: g.state,
      costumed: !!g.costumed, duels_lost: g.duels_lost,
      queue_rank: idx >= 0 ? idx + 1 : null,
      duel_with: g.state === "duel" && duel ? (duel.a && duel.a.id === g.id ? duel.b?.name : duel.a?.name) : null,
      duel_epreuve: g.state === "duel" && duel && duel.epreuve ? duel.epreuve.name : null,
      can_edit: !!s.inscriptions_open || g.track === "a_changer",
    };
  }

  // Candidats au duel : présents, pas encore passés, pas déjà en file/duel, chanson pas refusée
  pool(s, excludeIds = []) {
    const base = this.sql.exec("SELECT * FROM groups WHERE present=1 AND state='libre' AND track != 'a_changer' ORDER BY created_at ASC").toArray()
      .filter((g) => !excludeIds.includes(g.id));
    const allowed = ["inscrit"];
    if (s.include_waitlist) allowed.push("attente");
    if (s.include_walkins) allowed.push("ajout");
    let pool = base.filter((g) => allowed.includes(g.status));
    let auto = null;
    if (pool.length < 2) {
      // Plus assez d'inscrits pour un duel : la liste d'attente, puis les ajouts, complètent tout seuls
      for (const st of ["attente", "ajout"]) {
        if (allowed.includes(st)) continue;
        const extra = base.filter((g) => g.status === st);
        if (extra.length) { pool = pool.concat(extra); auto = st; allowed.push(st); }
        if (pool.length >= 2) break;
      }
    }
    return { pool, auto };
  }
  poolStats(s) {
    const { pool, auto } = this.pool(s);
    return { total: pool.length, costumed: pool.filter((g) => g.costumed).length, auto };
  }

  // Duel en cours (stocké dans les réglages)
  duelView(s) {
    const d = s.duel;
    if (!d) return null;
    const pack = (id) => {
      const g = this.groupBy("id", id);
      return g ? { id: g.id, name: g.name, size: g.size, title: g.title, artist: g.artist, costume: g.costume,
        costumed: !!g.costumed, track: g.track, duels_lost: g.duels_lost } : null;
    };
    const ep = d.epreuve ? s.epreuves.find((e) => e.id === d.epreuve) || null : null;
    return { a: pack(d.a), b: pack(d.b), epreuve: ep, at: d.at };
  }
  endDuel() {
    this.setSetting("duel", null);
  }

  // ---------- Admin : sessions ----------
  async checkAuth(request) {
    const h = request.headers.get("authorization") || "";
    const token = h.startsWith("Bearer ") ? h.slice(7) : "";
    if (!token) return false;
    const row = this.sql.exec("SELECT created_at FROM sessions WHERE token = ?", token).toArray()[0];
    if (!row) return false;
    return Date.now() - row.created_at <= 30 * 24 * 3600 * 1000;
  }
  newSession() {
    const token = randomToken();
    this.sql.exec("INSERT INTO sessions (token, created_at) VALUES (?, ?)", token, Date.now());
    return token;
  }

  async fetch(request) {
    try {
      return await this.route(request);
    } catch (e) {
      return err("Erreur serveur : " + (e && e.message ? e.message : e), 500);
    }
  }

  async route(request) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");
    const method = request.method;
    const body = method === "POST" ? await request.json().catch(() => ({})) : {};
    const s = this.getSettings();

    // ===================== PUBLIC =====================
    if (path === "/api/public" && method === "GET") {
      const c = this.counts();
      return json({ ...this.publicSettings(s), counts: { inscrits: c.inscrits, attente: c.attente } });
    }

    if (path === "/api/register" && method === "POST") {
      if (body.website) return json({ code: "OK" }); // pot de miel anti-robots
      const walkin = s.checkin_open;
      if (walkin && !s.walkins_open) return err("Les ajouts sur place ne sont pas ouverts pour l'instant.", 403);
      if (!walkin && !s.inscriptions_open) return err("Les inscriptions sont fermées.", 403);
      if (this.counts().total >= 500) return err("Nombre maximum d'inscriptions atteint.", 403);

      const name = clean(body.name, 40);
      const title = clean(body.title, 80);
      const artist = clean(body.artist, 60);
      const costume = clean(body.costume, 140);
      const contact = clean(body.contact, 80);
      const size = Math.round(Number(body.size));
      if (name.length < 2) return err("Donne ton prénom ou le nom de ton équipe.");
      if (!title || !artist) return err("Indique le titre et l'artiste de ta chanson.");
      if (!(size >= 1 && size <= s.max_size)) return err(`On chante de 1 à ${s.max_size} personnes.`);
      const nameKey = normalize(name);
      if (this.nameTaken(nameKey)) return err("Ce nom est déjà pris, choisis-en un autre.");
      const songKey = normalize(title) + "|" + normalize(artist);
      if (this.songTaken(songKey)) return err("Cette chanson est déjà prise. Choisis-en une autre !");

      let status = "ajout";
      if (!walkin) status = this.counts().inscrits < s.cap ? "inscrit" : "attente";
      let code = randomCode();
      while (this.groupBy("code", code)) code = randomCode();
      this.sql.exec(
        `INSERT INTO groups (code, name, name_key, size, title, artist, song_key, theme, costume, contact, status, present, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?)`,
        code, name, nameKey, size, title, artist, songKey, costume, contact, status, walkin ? 1 : 0, Date.now()
      );
      return json({ code, status });
    }

    let m = path.match(/^\/api\/group\/([A-Z0-9]{6})(\/(update|checkin|cancel))?$/);
    if (m) {
      const g = this.groupBy("code", m[1]);
      if (!g) return err("Inscription introuvable.", 404);
      const action = m[3];
      if (!action && method === "GET") return json({ group: this.groupView(g, s), settings: this.publicSettings(s) });

      if (action === "checkin" && method === "POST") {
        if (!s.checkin_open) return err("La confirmation de présence ouvrira le soir de l'événement.", 403);
        this.sql.exec("UPDATE groups SET present=1 WHERE id=?", g.id);
        return json({ ok: true });
      }
      if (action === "cancel" && method === "POST") {
        if (g.state !== "libre" && g.state !== "passe") return err("Vous êtes en duel ou appelés : va voir la régie.", 403);
        this.sql.exec("DELETE FROM groups WHERE id=?", g.id);
        if (g.status === "inscrit") this.promoteWaitlist();
        return json({ ok: true });
      }
      if (action === "update" && method === "POST") {
        if (!(s.inscriptions_open || g.track === "a_changer")) return err("Les modifications sont fermées.", 403);
        const title = clean(body.title ?? g.title, 80);
        const artist = clean(body.artist ?? g.artist, 60);
        const costume = clean(body.costume ?? g.costume, 140);
        const contact = clean(body.contact ?? g.contact, 80);
        const size = Math.round(Number(body.size ?? g.size));
        if (!title || !artist) return err("Indique le titre et l'artiste de ta chanson.");
        if (!(size >= 1 && size <= s.max_size)) return err(`On chante de 1 à ${s.max_size} personnes.`);
        const songKey = normalize(title) + "|" + normalize(artist);
        if (this.songTaken(songKey, g.id)) return err("Cette chanson est déjà prise. Choisis-en une autre !");
        const songChanged = songKey !== g.song_key;
        this.sql.exec(
          `UPDATE groups SET title=?, artist=?, song_key=?, costume=?, contact=?, size=?,
             track = CASE WHEN ? THEN 'a_verifier' ELSE track END,
             track_note = CASE WHEN ? THEN '' ELSE track_note END
           WHERE id=?`,
          title, artist, songKey, costume, contact, size, songChanged ? 1 : 0, songChanged ? 1 : 0, g.id
        );
        return json({ ok: true });
      }
      return err("Action inconnue.", 404);
    }

    // Le soir : retrouver son équipe par son nom (QR code sur place)
    if (path === "/api/find" && method === "GET") {
      if (!s.checkin_open) return err("La recherche ouvrira le soir de l'événement.", 403);
      const q = normalize(url.searchParams.get("q") || "");
      if (q.length < 2) return json({ results: [] });
      const rows = this.sql.exec("SELECT id, name, name_key, present, status FROM groups").toArray()
        .filter((g) => g.name_key.includes(q)).slice(0, 8)
        .map((g) => ({ id: g.id, name: g.name, present: !!g.present, status: g.status }));
      return json({ results: rows });
    }
    if (path === "/api/checkin-by-id" && method === "POST") {
      if (!s.checkin_open) return err("La confirmation de présence n'est pas encore ouverte.", 403);
      const g = this.groupBy("id", Number(body.id));
      if (!g) return err("Équipe introuvable.", 404);
      this.sql.exec("UPDATE groups SET present=1 WHERE id=?", g.id);
      return json({ ok: true, status: this.statusLite(g.id) });
    }
    m = path.match(/^\/api\/status\/(\d+)$/);
    if (m && method === "GET") {
      const st = this.statusLite(Number(m[1]));
      return st ? json(st) : err("Équipe introuvable.", 404);
    }

    // Écran de projection
    if (path === "/api/screen" && method === "GET") {
      const pack = (g) => g ? { name: g.name, size: g.size, title: g.title, artist: g.artist, costume: g.costume, costumed: !!g.costumed } : null;
      const duel = this.duelView(s);
      return json({
        title: s.title, place: s.place, date_text: s.date_text,
        checkin_open: s.checkin_open, walkins_open: s.walkins_open, costume_perk: s.costume_perk,
        scene: pack(this.scene()), next: this.queue().slice(0, 2).map(pack),
        duel: duel ? { a: duel.a && { name: duel.a.name, size: duel.a.size, costumed: duel.a.costumed },
          b: duel.b && { name: duel.b.name, size: duel.b.size, costumed: duel.b.costumed },
          epreuve: duel.epreuve, at: duel.at } : null,
        counts: this.counts(),
      });
    }

    // ===================== ADMIN =====================
    if (path === "/api/admin/status" && method === "GET") {
      return json({ needs_setup: !s.admin_hash });
    }
    if (path === "/api/admin/setup" && method === "POST") {
      if (s.admin_hash) return err("Le mot de passe admin existe déjà.", 403);
      const pw = String(body.password || "");
      if (pw.length < 6) return err("Mot de passe : 6 caractères minimum.");
      const salt = randomToken().slice(0, 16);
      this.setSetting("admin_salt", salt);
      this.setSetting("admin_hash", await sha256(salt + pw));
      return json({ token: this.newSession() });
    }
    if (path === "/api/admin/login" && method === "POST") {
      if (!s.admin_hash) return err("Crée d'abord le mot de passe admin.", 403);
      const ok = (await sha256(s.admin_salt + String(body.password || ""))) === s.admin_hash;
      if (!ok) return err("Mot de passe incorrect.", 401);
      return json({ token: this.newSession() });
    }

    if (path.startsWith("/api/admin/")) {
      if (!(await this.checkAuth(request))) return err("Connexion admin requise.", 401);

      if (path === "/api/admin/data" && method === "GET") {
        const groups = this.allGroups().map((g) => ({ ...g, wait_rank: this.waitRank(g) }));
        const { admin_hash, admin_salt, themes, ...settings } = s;
        return json({ settings, groups, counts: this.counts(), pool: this.poolStats(s), duel: this.duelView(s) });
      }

      if (path === "/api/admin/settings" && method === "POST") {
        const bools = ["inscriptions_open", "checkin_open", "walkins_open", "include_waitlist", "include_walkins"];
        for (const k of bools) if (k in body) this.setSetting(k, !!body[k]);
        if ("title" in body) this.setSetting("title", clean(body.title, 60) || DEFAULTS.title);
        if ("place" in body) this.setSetting("place", clean(body.place, 60));
        if ("date_text" in body) this.setSetting("date_text", clean(body.date_text, 80));
        if ("costume_perk" in body) this.setSetting("costume_perk", clean(body.costume_perk, 120));
        if ("max_size" in body) {
          const n = Math.round(Number(body.max_size));
          if (!(n >= 1 && n <= 20)) return err("Taille d'équipe : entre 1 et 20.");
          this.setSetting("max_size", n);
        }
        if ("cap" in body) {
          const n = Math.round(Number(body.cap));
          if (!(n >= 1 && n <= 300)) return err("Nombre de places : entre 1 et 300.");
          this.setSetting("cap", n);
          this.promoteWaitlist(); // si on ajoute des places, la liste d'attente monte toute seule
        }
        return json({ ok: true });
      }

      if (path === "/api/admin/epreuves" && method === "POST") {
        const list = Array.isArray(body.epreuves) ? body.epreuves : [];
        if (!list.length) return err("Il faut au moins une épreuve.");
        const out = [];
        const ids = new Set();
        for (const t of list) {
          const name = clean(t.name, 40);
          if (!name) return err("Chaque épreuve doit avoir un nom.");
          let id = t.id ? clean(t.id, 60) : slug(name);
          while (ids.has(id)) id += "-2";
          ids.add(id);
          const color = /^#[0-9a-fA-F]{6}$/.test(t.color || "") ? t.color : "#888888";
          out.push({ id, name, color });
        }
        this.setSetting("epreuves", out);
        return json({ ok: true, epreuves: out });
      }

      // ----- Duel : on gagne sa place pour chanter -----
      if (path === "/api/admin/duel/start" && method === "POST") {
        if (s.duel) return err("Un duel est déjà en cours.");
        const { pool, auto } = this.pool(s);
        if (pool.length === 0) return err("Personne de présent dans le tirage.", 409);
        if (pool.length === 1) return err(`Il ne reste qu'un candidat (${pool[0].name}) : fais-le monter directement avec « Appeler maintenant ».`, 409);
        const a = weightedPick(pool);
        const b = weightedPick(pool.filter((g) => g.id !== a.id));
        this.sql.exec("UPDATE groups SET state='duel' WHERE id IN (?, ?)", a.id, b.id);
        this.setSetting("duel", { a: a.id, b: b.id, epreuve: null, at: Date.now() });
        return json({ ok: true, a: a.name, b: b.name, auto });
      }
      if (path === "/api/admin/duel/epreuve" && method === "POST") {
        if (!s.duel) return err("Pas de duel en cours.");
        const ep = s.epreuves.find((e) => e.id === body.id);
        if (!ep) return err("Épreuve inconnue.");
        this.setSetting("duel", { ...s.duel, epreuve: ep.id });
        return json({ ok: true });
      }
      if (path === "/api/admin/duel/win" && method === "POST") {
        if (!s.duel) return err("Pas de duel en cours.");
        const winner = Number(body.winner);
        if (winner !== s.duel.a && winner !== s.duel.b) return err("Ce n'est pas un des deux duellistes.");
        const loser = winner === s.duel.a ? s.duel.b : s.duel.a;
        this.sql.exec("UPDATE groups SET state='libre', duels_lost = duels_lost + 1 WHERE id=? AND state='duel'", loser);
        this.sql.exec("UPDATE groups SET state='libre' WHERE id=?", winner);
        this.endDuel();
        this.enqueue(winner, s.duel.epreuve || null);
        const g = this.groupBy("id", winner);
        return json({ ok: true, winner: g ? g.name : null, state: g ? g.state : null });
      }
      if (path === "/api/admin/duel/cancel" && method === "POST") {
        if (!s.duel) return json({ ok: true });
        this.sql.exec("UPDATE groups SET state='libre' WHERE state='duel'");
        this.endDuel();
        return json({ ok: true });
      }
      // Un des duellistes n'est pas là : il sort (absent) et on tire un remplaçant
      if (path === "/api/admin/duel/replace" && method === "POST") {
        if (!s.duel) return err("Pas de duel en cours.");
        const out = Number(body.id);
        if (out !== s.duel.a && out !== s.duel.b) return err("Ce n'est pas un des deux duellistes.");
        const other = out === s.duel.a ? s.duel.b : s.duel.a;
        this.sql.exec("UPDATE groups SET state='libre', present=0 WHERE id=?", out);
        const { pool } = this.pool(s, [other]);
        if (!pool.length) {
          this.sql.exec("UPDATE groups SET state='libre' WHERE id=?", other);
          this.endDuel();
          return err("Plus personne pour le remplacer : duel annulé. Fais monter l'autre directement si besoin.", 409);
        }
        const r = weightedPick(pool);
        this.sql.exec("UPDATE groups SET state='duel' WHERE id=?", r.id);
        this.setSetting("duel", { ...s.duel, a: out === s.duel.a ? r.id : s.duel.a, b: out === s.duel.b ? r.id : s.duel.b });
        return json({ ok: true, replacement: r.name });
      }

      // Passer à l'équipe suivante : celle sur scène a fini, la 1re de la file monte sur scène
      if (path === "/api/admin/next" && method === "POST") {
        this.sql.exec("UPDATE groups SET state='passe', passed_at=?, queue_pos=NULL WHERE state='scene'", Date.now());
        const first = this.queue()[0];
        if (first) this.sql.exec("UPDATE groups SET state='scene', queue_pos=NULL WHERE id=?", first.id);
        return json({ ok: true, scene: first ? first.name : null });
      }

      m = path.match(/^\/api\/admin\/group\/(\d+)$/);
      if (m && method === "POST") {
        const g = this.groupBy("id", Number(m[1]));
        if (!g) return err("Équipe introuvable.", 404);
        const a = body.action;
        if (g.state === "duel" && ["queue", "absent", "delete", "unqueue"].includes(a)) return err("Cette équipe est en duel : termine ou annule le duel d'abord.");
        if (a === "track") {
          if (!TRACK.includes(body.value)) return err("Valeur inconnue.");
          this.sql.exec("UPDATE groups SET track=?, track_note=? WHERE id=?", body.value, body.value === "a_changer" ? clean(body.note, 200) : "", g.id);
        } else if (a === "present") {
          this.sql.exec("UPDATE groups SET present=? WHERE id=?", body.value ? 1 : 0, g.id);
        } else if (a === "costumed") {
          this.sql.exec("UPDATE groups SET costumed=? WHERE id=?", body.value ? 1 : 0, g.id);
        } else if (a === "status") {
          if (!STATUS.includes(body.value)) return err("Statut inconnu.");
          this.sql.exec("UPDATE groups SET status=? WHERE id=?", body.value, g.id);
        } else if (a === "queue") {
          // Gagne sa place d'office (sans duel)
          if (g.state !== "libre") return err("Cette équipe est déjà dans la file ou déjà passée.");
          this.sql.exec("UPDATE groups SET present=1 WHERE id=?", g.id);
          this.enqueue(g.id, null);
        } else if (a === "unqueue") {
          this.sql.exec("UPDATE groups SET state='libre', queue_pos=NULL, picked_theme=NULL WHERE id=?", g.id);
        } else if (a === "absent") {
          this.sql.exec("UPDATE groups SET state='libre', present=0, queue_pos=NULL, picked_theme=NULL WHERE id=?", g.id);
        } else if (a === "unpass") {
          this.sql.exec("UPDATE groups SET state='libre', passed_at=NULL WHERE id=?", g.id);
        } else if (a === "delete") {
          this.sql.exec("DELETE FROM groups WHERE id=?", g.id);
          if (g.status === "inscrit") this.promoteWaitlist();
        } else {
          return err("Action inconnue.");
        }
        return json({ ok: true });
      }

      if (path === "/api/admin/export.csv" && method === "GET") {
        const lab = { inscrit: "Inscrit", attente: "Liste d'attente", ajout: "Ajout sur place" };
        const trk = { a_verifier: "À vérifier", ok: "Piste OK", a_changer: "À changer" };
        const rows = this.sql.exec("SELECT * FROM groups ORDER BY created_at ASC").toArray();
        const esc = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
        const lines = [["Titre", "Artiste", "Nom", "Chanteurs", "Statut", "Piste", "Déguisé", "Déguisement prévu", "Contact", "Code"].map(esc).join(";")];
        for (const g of rows) lines.push([g.title, g.artist, g.name, g.size, lab[g.status], trk[g.track], g.costumed ? "Oui" : "", g.costume, g.contact, g.code].map(esc).join(";"));
        return new Response("\ufeff" + lines.join("\r\n"), {
          headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="karaoke-chansons.csv"' },
        });
      }

      if (path === "/api/admin/password" && method === "POST") {
        const pw = String(body.password || "");
        if (pw.length < 6) return err("Mot de passe : 6 caractères minimum.");
        const salt = randomToken().slice(0, 16);
        this.setSetting("admin_salt", salt);
        this.setSetting("admin_hash", await sha256(salt + pw));
        this.sql.exec("DELETE FROM sessions");
        return json({ token: this.newSession() });
      }

      if (path === "/api/admin/reset" && method === "POST") {
        if (body.confirm !== "EFFACER") return err("Tape EFFACER pour confirmer.");
        this.sql.exec("DELETE FROM groups");
        this.endDuel();
        return json({ ok: true });
      }

      return err("Route admin inconnue.", 404);
    }

    return err("Route inconnue.", 404);
  }

  enqueue(id, epreuve) {
    const max = this.sql.exec("SELECT COALESCE(MAX(queue_pos), 0) AS m FROM groups").toArray()[0].m;
    this.sql.exec("UPDATE groups SET state='file', queue_pos=?, picked_theme=? WHERE id=?", max + 1, epreuve, id);
    // S'il n'y a personne sur scène, la 1re équipe de la file monte directement
    if (!this.scene()) {
      const first = this.queue()[0];
      if (first) this.sql.exec("UPDATE groups SET state='scene', queue_pos=NULL WHERE id=?", first.id);
    }
  }

  statusLite(id) {
    const g = this.groupBy("id", id);
    if (!g) return null;
    const idx = this.queue().findIndex((x) => x.id === g.id);
    return { id: g.id, name: g.name, present: !!g.present, state: g.state, queue_rank: idx >= 0 ? idx + 1 : null, status: g.status };
  }
}
