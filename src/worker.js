// Rapido Karaoké — Worker Cloudflare + Durable Object SQLite
// Même base que rapido-quiz et rapido-artistes.
// Principe de la soirée : AUCUNE inscription à l'avance. Sur place, on scanne le QR code et on entre
// son prénom ou son nom d'équipe. 2 joueurs sont tirés au sort, ils font un défi, et le gagnant
// choisit sa chanson sur le moment dans la liste, puis la chante en entier.
import { DurableObject } from "cloudflare:workers";
import { DEFAULT_SONGS } from "./songs.js";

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
const DEFAULT_EPREUVES = [
  { id: "cow-boys", name: "Le duel de cow-boys", color: "#c2410c", rule: "Dos à dos. Au mot « micro », on se retourne et on dégaine ! Premier à 2 points." },
  { id: "culture-g", name: "Culture G", color: "#2563eb", rule: "Le premier qui lève la main répond. Premier à 2 points." },
  { id: "pyramide", name: "La pyramide", color: "#0e7490", rule: "6 gobelets à monter en pyramide, puis à remettre en pile. Le plus rapide gagne." },
  { id: "devine-le-mot", name: "Devine le mot", color: "#7c3aed", rule: "3 indices, du plus vague au plus facile. Premier à 2 points." },
  { id: "biscuit", name: "Le biscuit", color: "#a16207", rule: "Du front à la bouche, sans les mains !" },
  { id: "liste", name: "La liste", color: "#be185d", rule: "Chacun son tour, un mot du thème. Celui qui répète ou bloque a perdu." },
];

const DEFAULTS = {
  title: "Karaoké XXL",
  place: "Boom Boom Villette",
  date_text: "Vendredi 15 janvier · 20h–23h",
  max_size: 6,
  open: false,          // le jeu est ouvert (le soir même) : on peut entrer dans le tirage
  songs_public: false,  // la liste des chansons est visible avant la soirée
  show_defi: false,     // le défi choisi reste secret (régie seulement) sauf si on active cette option
  costume_perk: "",
  epreuves: DEFAULT_EPREUVES,
  songs: DEFAULT_SONGS,
  duel: null,
};
const MAX_PLAYERS = 500;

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

const songKeyOf = (title, artist) => normalize(title) + "|" + normalize(artist);

export class KaraokeDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // Copies en mémoire : avec 300 téléphones connectés, on ne relit pas la base à chaque appel
    this.cacheGroups = null;
    this.cacheSettings = null;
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
    const cols = this.sql.exec("PRAGMA table_info(groups)").toArray().map((c) => c.name);
    if (!cols.includes("costumed")) this.sql.exec("ALTER TABLE groups ADD COLUMN costumed INTEGER NOT NULL DEFAULT 0");
    if (!cols.includes("duels_lost")) this.sql.exec("ALTER TABLE groups ADD COLUMN duels_lost INTEGER NOT NULL DEFAULT 0");
    // v3 : plus d'inscription à l'avance, plus de roue → les 6 défis remplacent les anciennes épreuves
    const ver = this.sql.exec("SELECT v FROM settings WHERE k='schema_version'").toArray()[0];
    if (!ver || JSON.parse(ver.v) < 3) {
      const date = this.sql.exec("SELECT v FROM settings WHERE k='date_text'").toArray()[0];
      if (date && JSON.parse(date.v) === "Vendredi 15 janvier · 20h–22h") this.setSetting("date_text", DEFAULTS.date_text);
      this.setSetting("epreuves", DEFAULT_EPREUVES);
      this.setSetting("duel", null);
      this.write("UPDATE groups SET state='libre' WHERE state='duel'");
      this.setSetting("schema_version", 3);
    }
  }

  // ---------- Réglages ----------
  getSettings() {
    if (!this.cacheSettings) {
      const s = { ...DEFAULTS };
      for (const row of this.sql.exec("SELECT k, v FROM settings").toArray()) {
        try { s[row.k] = JSON.parse(row.v); } catch { /* ignore */ }
      }
      this.cacheSettings = s;
    }
    return this.cacheSettings;
  }
  setSetting(k, v) {
    this.sql.exec("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v));
    this.cacheSettings = null;
  }
  publicSettings(s) {
    return { title: s.title, place: s.place, date_text: s.date_text, max_size: s.max_size, costume_perk: s.costume_perk, open: !!s.open };
  }

  // ---------- Joueurs (solos et équipes) ----------
  write(q, ...args) {
    this.sql.exec(q, ...args);
    this.cacheGroups = null;
  }
  groups() {
    if (!this.cacheGroups) this.cacheGroups = this.sql.exec("SELECT * FROM groups ORDER BY created_at DESC, id DESC").toArray();
    return this.cacheGroups;
  }
  groupBy(field, value) {
    return this.groups().find((g) => g[field] === value) || null;
  }
  counts() {
    const gs = this.groups();
    const n = (f) => gs.filter(f).length;
    return { total: gs.length, equipes: n((g) => g.size > 1), presents: n((g) => g.present), deguises: n((g) => g.costumed), passes: n((g) => g.state === "passe") };
  }
  queue() {
    return this.groups().filter((g) => g.state === "file").sort((a, b) => a.queue_pos - b.queue_pos);
  }
  scene() {
    return this.groups().find((g) => g.state === "scene") || null;
  }
  addPlayer(body, s) {
    const name = clean(body.name, 40);
    const size = Math.round(Number(body.size || 1));
    const nameKey = normalize(name);
    if (name.length < 2 || !nameKey) return { error: "Donne ton prénom ou le nom de ton équipe (2 lettres minimum)." };
    if (!(size >= 1 && size <= s.max_size)) return { error: `On chante de 1 à ${s.max_size} personnes.` };
    if (this.groups().length >= MAX_PLAYERS) return { error: "Le tirage est complet." };
    if (this.groupBy("name_key", nameKey)) return { error: "Ce nom est déjà pris. Ajoute une initiale ou un surnom !" };
    let code = randomCode();
    while (this.groupBy("code", code)) code = randomCode();
    this.write(
      `INSERT INTO groups (code, name, name_key, size, title, artist, song_key, status, present, costumed, created_at)
       VALUES (?, ?, ?, ?, '', '', '', 'inscrit', 1, ?, ?)`,
      code, name, nameKey, size, body.costumed ? 1 : 0, Date.now());
    return { code };
  }

  // ---------- Chansons ----------
  songList(s) {
    const used = new Set(this.groups().filter((g) => g.song_key).map((g) => g.song_key));
    return s.songs.map((x, i) => ({ i, title: x.title, artist: x.artist, used: used.has(songKeyOf(x.title, x.artist)) }));
  }
  setSong(g, title, artist) {
    const key = songKeyOf(title, artist);
    if (this.groups().some((x) => x.id !== g.id && x.song_key === key)) return "Cette chanson est déjà prise ce soir. Choisis-en une autre !";
    this.write("UPDATE groups SET title=?, artist=?, song_key=? WHERE id=?", title, artist, key, g.id);
    return null;
  }

  groupView(g, s) {
    const idx = this.queue().findIndex((x) => x.id === g.id);
    const duel = this.duelView(s);
    const inDuel = g.state === "duel" && duel;
    return {
      code: g.code, name: g.name, size: g.size, title: g.title, artist: g.artist,
      present: !!g.present, state: g.state, costumed: !!g.costumed, duels_lost: g.duels_lost,
      queue_rank: idx >= 0 ? idx + 1 : null,
      duel_with: inDuel ? (duel.a?.id === g.id ? duel.b?.name : duel.a?.name) : null,
      must_choose: (g.state === "file" || g.state === "scene") && !g.title,
    };
  }

  // Tirage : présents, pas encore passés, pas déjà en duel ou en attente de chanter
  pool(excludeIds = []) {
    return this.groups().filter((g) => g.present && g.state === "libre" && !excludeIds.includes(g.id));
  }

  duelView(s) {
    const d = s.duel;
    if (!d) return null;
    const pack = (id) => {
      const g = this.groupBy("id", id);
      return g ? { id: g.id, name: g.name, size: g.size, costumed: !!g.costumed, duels_lost: g.duels_lost } : null;
    };
    return { a: pack(d.a), b: pack(d.b), epreuve: s.epreuves.find((e) => e.id === d.epreuve) || null, at: d.at };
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
      const show = s.open || s.songs_public;
      return json({ ...this.publicSettings(s), songs: show ? this.songList(s) : [], counts: { total: this.counts().total } });
    }

    if (path === "/api/register" && method === "POST") {
      if (body.website) return json({ code: "OK" }); // pot de miel anti-robots
      if (!s.open) return err("Le jeu n'est pas encore ouvert : ça se passe sur place, le soir du karaoké.", 403);
      const r = this.addPlayer(body, s);
      return r.error ? err(r.error) : json({ code: r.code });
    }

    let m = path.match(/^\/api\/group\/([A-Z0-9]{6})(\/(song|back|leave))?$/);
    if (m) {
      const g = this.groupBy("code", m[1]);
      if (!g) return err("Joueur introuvable.", 404);
      const action = m[3];
      if (!action && method === "GET") {
        const view = this.groupView(g, s);
        return json({ group: view, settings: this.publicSettings(s), songs: view.must_choose ? this.songList(s) : undefined });
      }
      if (action === "song" && method === "POST") {
        if (g.state !== "file" && g.state !== "scene") return err("Il faut d'abord gagner un duel !", 403);
        if (g.title) return err("Ta chanson est déjà choisie. Pour changer, va voir la régie.", 403);
        const song = s.songs[Number(body.i)];
        if (!song || (body.title && body.title !== song.title)) return err("La liste a changé, choisis à nouveau.", 409);
        const e = this.setSong(g, song.title, song.artist);
        return e ? err(e) : json({ ok: true });
      }
      if (action === "back" && method === "POST") {
        if (!s.open) return err("Le jeu n'est pas ouvert.", 403);
        this.write("UPDATE groups SET present=1 WHERE id=?", g.id);
        return json({ ok: true });
      }
      if (action === "leave" && method === "POST") {
        if (g.state !== "libre") return err("Vous êtes appelés : allez voir la régie.", 403);
        this.write("DELETE FROM groups WHERE id=?", g.id);
        return json({ ok: true });
      }
      return err("Action inconnue.", 404);
    }

    // Écran de projection
    if (path === "/api/screen" && method === "GET") {
      const pack = (g) => g ? { name: g.name, size: g.size, title: g.title, artist: g.artist, costumed: !!g.costumed } : null;
      const c = this.counts();
      const duel = this.duelView(s);
      if (duel && !s.show_defi) duel.epreuve = null;
      return json({
        ...this.publicSettings(s),
        scene: pack(this.scene()), next: this.queue().slice(0, 2).map(pack),
        duel, counts: { total: c.total },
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
      const hash = await sha256(salt + pw);
      this.setSetting("admin_salt", salt);
      this.setSetting("admin_hash", hash);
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
      return this.adminRoute(path, method, body, this.getSettings());
    }
    return err("Route inconnue.", 404);
  }

  async adminRoute(path, method, body, s) {
    if (path === "/api/admin/data" && method === "GET") {
      const { title, place, date_text, max_size, open, songs_public, show_defi, costume_perk, epreuves } = s;
      const groups = this.groups().map(({ id, code, name, size, title, artist, present, state, queue_pos, picked_theme, costumed, duels_lost, created_at }) =>
        ({ id, code, name, size, title, artist, present, state, queue_pos, picked_theme, costumed, duels_lost, created_at }));
      const pool = this.pool();
      return json({
        settings: { title, place, date_text, max_size, open, songs_public, show_defi, costume_perk, epreuves },
        songs: this.songList(s), groups, counts: this.counts(), duel: this.duelView(s),
        pool: { total: pool.length, costumed: pool.filter((g) => g.costumed).length },
      });
    }

    if (path === "/api/admin/settings" && method === "POST") {
      for (const k of ["open", "songs_public", "show_defi"]) if (k in body) this.setSetting(k, !!body[k]);
      if ("title" in body) this.setSetting("title", clean(body.title, 60) || DEFAULTS.title);
      if ("place" in body) this.setSetting("place", clean(body.place, 60));
      if ("date_text" in body) this.setSetting("date_text", clean(body.date_text, 80));
      if ("costume_perk" in body) this.setSetting("costume_perk", clean(body.costume_perk, 120));
      if ("max_size" in body) {
        const n = Math.round(Number(body.max_size));
        if (!(n >= 1 && n <= 20)) return err("Taille d'équipe : entre 1 et 20.");
        this.setSetting("max_size", n);
      }
      return json({ ok: true });
    }

    if (path === "/api/admin/epreuves" && method === "POST") {
      const list = Array.isArray(body.epreuves) ? body.epreuves : [];
      if (!list.length) return err("Il faut au moins un défi.");
      const out = [];
      const ids = new Set();
      for (const t of list) {
        const name = clean(t.name, 40);
        if (!name) return err("Chaque défi doit avoir un nom.");
        let id = t.id ? clean(t.id, 60) : slug(name);
        while (ids.has(id)) id += "-2";
        ids.add(id);
        const color = /^#[0-9a-fA-F]{6}$/.test(t.color || "") ? t.color : "#7c3aed";
        out.push({ id, name, color, rule: clean(t.rule, 140) });
      }
      this.setSetting("epreuves", out);
      return json({ ok: true, epreuves: out });
    }

    if (path === "/api/admin/songs" && method === "POST") {
      const out = [];
      const seen = new Set();
      for (const line of String(body.text || "").split(/\r?\n/)) {
        if (!line.trim()) continue;
        const p = line.split(/\s+[-–—]\s+/);
        const title = clean(p[0], 80), artist = clean(p.slice(1).join(" - "), 80);
        if (!title || !artist) return err(`Ligne à corriger : « ${clean(line, 60)} ». Écris « Titre - Artiste ».`);
        const key = songKeyOf(title, artist);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ title, artist });
      }
      if (!out.length) return err("La liste est vide.");
      if (out.length > 400) return err("400 chansons maximum.");
      this.setSetting("songs", out);
      return json({ ok: true, count: out.length });
    }

    if (path === "/api/admin/add" && method === "POST") {
      const r = this.addPlayer(body, s);
      return r.error ? err(r.error) : json({ ok: true });
    }

    // ----- Duel : on gagne sa place pour chanter -----
    if (path === "/api/admin/duel/start" && method === "POST") {
      if (s.duel) return err("Un duel est déjà en cours.");
      const pool = this.pool();
      if (pool.length === 0) return err("Personne dans le tirage.", 409);
      if (pool.length === 1) return err(`Il ne reste qu'un joueur (${pool[0].name}) : donne-lui sa place d'office.`, 409);
      const a = weightedPick(pool);
      const b = weightedPick(pool.filter((g) => g.id !== a.id));
      this.write("UPDATE groups SET state='duel' WHERE id IN (?, ?)", a.id, b.id);
      this.setSetting("duel", { a: a.id, b: b.id, epreuve: null, at: Date.now() });
      return json({ ok: true, a: a.name, b: b.name });
    }
    if (path === "/api/admin/duel/epreuve" && method === "POST") {
      if (!s.duel) return err("Pas de duel en cours.");
      const ep = s.epreuves.find((e) => e.id === body.id);
      if (!ep) return err("Défi inconnu.");
      this.setSetting("duel", { ...s.duel, epreuve: ep.id });
      return json({ ok: true });
    }
    if (path === "/api/admin/duel/win" && method === "POST") {
      if (!s.duel) return err("Pas de duel en cours.");
      const winner = Number(body.winner);
      if (winner !== s.duel.a && winner !== s.duel.b) return err("Ce n'est pas un des deux duellistes.");
      const loser = winner === s.duel.a ? s.duel.b : s.duel.a;
      this.write("UPDATE groups SET state='libre', duels_lost = duels_lost + 1 WHERE id=? AND state='duel'", loser);
      this.setSetting("duel", null);
      this.enqueue(winner, s.duel.epreuve || null);
      const g = this.groupBy("id", winner);
      return json({ ok: true, winner: g ? g.name : null, state: g ? g.state : null });
    }
    if (path === "/api/admin/duel/cancel" && method === "POST") {
      this.write("UPDATE groups SET state='libre' WHERE state='duel'");
      this.setSetting("duel", null);
      return json({ ok: true });
    }
    // Un des duellistes n'est pas là : il sort (absent) et on tire un remplaçant
    if (path === "/api/admin/duel/replace" && method === "POST") {
      if (!s.duel) return err("Pas de duel en cours.");
      const out = Number(body.id);
      if (out !== s.duel.a && out !== s.duel.b) return err("Ce n'est pas un des deux duellistes.");
      const other = out === s.duel.a ? s.duel.b : s.duel.a;
      this.write("UPDATE groups SET state='libre', present=0 WHERE id=?", out);
      const pool = this.pool([other]);
      if (!pool.length) {
        this.write("UPDATE groups SET state='libre' WHERE id=?", other);
        this.setSetting("duel", null);
        return err("Plus personne pour le remplacer : duel annulé. Donne sa place à l'autre si besoin.", 409);
      }
      const r = weightedPick(pool);
      this.write("UPDATE groups SET state='duel' WHERE id=?", r.id);
      this.setSetting("duel", { ...s.duel, a: out === s.duel.a ? r.id : s.duel.a, b: out === s.duel.b ? r.id : s.duel.b });
      return json({ ok: true, replacement: r.name });
    }

    // Chanson terminée : le suivant de la file monte sur scène
    if (path === "/api/admin/next" && method === "POST") {
      this.write("UPDATE groups SET state='passe', passed_at=?, queue_pos=NULL WHERE state='scene'", Date.now());
      const first = this.queue()[0];
      if (first) this.write("UPDATE groups SET state='scene', queue_pos=NULL WHERE id=?", first.id);
      return json({ ok: true, scene: first ? first.name : null });
    }

    const m = path.match(/^\/api\/admin\/group\/(\d+)$/);
    if (m && method === "POST") {
      const g = this.groupBy("id", Number(m[1]));
      if (!g) return err("Joueur introuvable.", 404);
      const a = body.action;
      if (g.state === "duel" && ["queue", "absent", "present", "delete", "unqueue"].includes(a)) return err("Ce joueur est en duel : termine ou annule le duel d'abord.");
      // Remettre quelqu'un dans le tirage libère aussi sa chanson
      const free = "state='libre', queue_pos=NULL, picked_theme=NULL, passed_at=NULL, title='', artist='', song_key=''";
      if (a === "present") this.write("UPDATE groups SET present=? WHERE id=?", body.value ? 1 : 0, g.id);
      else if (a === "costumed") this.write("UPDATE groups SET costumed=? WHERE id=?", body.value ? 1 : 0, g.id);
      else if (a === "song") {
        const title = clean(body.title, 80), artist = clean(body.artist, 80);
        if (!title) this.write("UPDATE groups SET title='', artist='', song_key='' WHERE id=?", g.id);
        else {
          const e = this.setSong(g, title, artist);
          if (e) return err(e);
        }
      } else if (a === "queue") {
        if (g.state !== "libre") return err("Ce joueur est déjà appelé ou déjà passé.");
        this.write("UPDATE groups SET present=1 WHERE id=?", g.id);
        this.enqueue(g.id, null);
      } else if (a === "unqueue" || a === "unpass") this.write(`UPDATE groups SET ${free} WHERE id=?`, g.id);
      else if (a === "absent") this.write(`UPDATE groups SET ${free}, present=0 WHERE id=?`, g.id);
      else if (a === "delete") this.write("DELETE FROM groups WHERE id=?", g.id);
      else return err("Action inconnue.");
      return json({ ok: true });
    }

    if (path === "/api/admin/export.csv" && method === "GET") {
      const esc = (v) => '"' + String(v ?? "").replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"';
      const lines = [["Nom", "Chanteurs", "Déguisé", "A chanté", "Titre", "Artiste"].map(esc).join(";")];
      for (const g of [...this.groups()].reverse()) lines.push([g.name, g.size, g.costumed ? "Oui" : "", g.state === "passe" ? "Oui" : "", g.title, g.artist].map(esc).join(";"));
      return new Response("\ufeff" + lines.join("\r\n"), {
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="karaoke-soiree.csv"' },
      });
    }

    if (path === "/api/admin/password" && method === "POST") {
      const pw = String(body.password || "");
      if (pw.length < 6) return err("Mot de passe : 6 caractères minimum.");
      const salt = randomToken().slice(0, 16);
      const hash = await sha256(salt + pw);
      this.setSetting("admin_salt", salt);
      this.setSetting("admin_hash", hash);
      this.sql.exec("DELETE FROM sessions");
      return json({ token: this.newSession() });
    }

    if (path === "/api/admin/reset" && method === "POST") {
      if (body.confirm !== "EFFACER") return err("Tape EFFACER pour confirmer.");
      this.write("DELETE FROM groups");
      this.setSetting("duel", null);
      return json({ ok: true });
    }
    return err("Route admin inconnue.", 404);
  }

  enqueue(id, epreuve) {
    const max = Math.max(0, ...this.groups().map((g) => g.queue_pos || 0));
    this.write("UPDATE groups SET state='file', queue_pos=?, picked_theme=? WHERE id=?", max + 1, epreuve, id);
    // S'il n'y a personne sur scène, le 1er de la file monte directement
    if (!this.scene()) {
      const first = this.queue()[0];
      if (first) this.write("UPDATE groups SET state='scene', queue_pos=NULL WHERE id=?", first.id);
    }
  }
}
