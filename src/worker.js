// Rapido Karaoké — Worker Cloudflare + Durable Object SQLite
// Même base que rapido-quiz et rapido-artistes.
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
const DEFAULT_THEMES = [
  { id: "annees-80", name: "Années 80", color: "#8b5cf6" },
  { id: "annees-90-2000", name: "Années 90–2000", color: "#06b6d4" },
  { id: "variete-francaise", name: "Variété française", color: "#3b82f6" },
  { id: "rap-rnb", name: "Rap & R'n'B", color: "#f97316" },
  { id: "rock", name: "Rock", color: "#ef4444" },
  { id: "disney-generiques", name: "Disney & génériques", color: "#22c55e" },
  { id: "slows-amour", name: "Slows & chansons d'amour", color: "#ff3d8b" },
  { id: "joker", name: "Joker", color: "#facc15", joker: true },
];

const DEFAULTS = {
  title: "Karaoké XXL",
  place: "Boom Boom Villette",
  date_text: "Vendredi 15 janvier · 20h–22h",
  cap: 20,
  max_size: 6,
  inscriptions_open: true,
  checkin_open: false,
  walkins_open: false,
  include_waitlist: false,
  include_walkins: false,
  themes: DEFAULT_THEMES,
  public_url: "",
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
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " et ")
    .replace(/\b(the|le|la|les|l)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "");
}
function randInt(n) {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % n;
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
  return normalize(s).slice(0, 40) || "theme";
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
        theme TEXT NOT NULL,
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
      cap: s.cap, max_size: s.max_size,
      inscriptions_open: s.inscriptions_open, checkin_open: s.checkin_open, walkins_open: s.walkins_open,
      themes: s.themes, public_url: s.public_url,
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
      SUM(present=1) AS presents, SUM(state='passe') AS passes, COUNT(*) AS total FROM groups`).toArray()[0];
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
    let free = s.cap - inscrits;
    if (free <= 0) return;
    const rows = this.sql.exec("SELECT id FROM groups WHERE status='attente' ORDER BY created_at ASC, id ASC LIMIT ?", free).toArray();
    for (const r of rows) this.sql.exec("UPDATE groups SET status='inscrit' WHERE id=?", r.id);
  }

  // Vue d'une équipe pour sa page perso
  groupView(g, s) {
    const theme = s.themes.find((t) => t.id === g.theme);
    const q = this.queue();
    const idx = q.findIndex((x) => x.id === g.id);
    return {
      code: g.code, name: g.name, size: g.size, title: g.title, artist: g.artist,
      theme: g.theme, theme_name: theme ? theme.name : g.theme, theme_color: theme ? theme.color : "#888",
      costume: g.costume, contact: g.contact, status: g.status, wait_rank: this.waitRank(g),
      track: g.track, track_note: g.track_note, present: !!g.present, state: g.state,
      queue_rank: idx >= 0 ? idx + 1 : null,
      can_edit: !!s.inscriptions_open || g.track === "a_changer",
    };
  }

  // Équipes qu'on peut tirer : présentes, pas encore passées, pas en file, piste pas refusée
  pool(s) {
    const base = this.sql.exec("SELECT * FROM groups WHERE present=1 AND state='libre' AND track != 'a_changer' ORDER BY created_at ASC").toArray();
    const allowed = ["inscrit"];
    if (s.include_waitlist) allowed.push("attente");
    if (s.include_walkins) allowed.push("ajout");
    let pool = base.filter((g) => allowed.includes(g.status));
    let auto = null;
    if (!pool.length) {
      // Plus aucun inscrit en attente : la liste d'attente, puis les ajouts, prennent le relais tout seuls
      for (const st of ["attente", "ajout"]) {
        const p = base.filter((g) => g.status === st);
        if (p.length) { pool = p; auto = st; break; }
      }
    }
    return { pool, auto };
  }
  poolStats(s) {
    const { pool, auto } = this.pool(s);
    const byTheme = {};
    for (const t of s.themes) byTheme[t.id] = 0;
    for (const g of pool) byTheme[g.theme] = (byTheme[g.theme] || 0) + 1;
    return { total: pool.length, by_theme: byTheme, auto };
  }

  // ---------- Admin : sessions ----------
  async checkAuth(request) {
    const h = request.headers.get("authorization") || "";
    const token = h.startsWith("Bearer ") ? h.slice(7) : "";
    if (!token) return false;
    const row = this.sql.exec("SELECT created_at FROM sessions WHERE token = ?", token).toArray()[0];
    if (!row) return false;
    if (Date.now() - row.created_at > 30 * 24 * 3600 * 1000) return false;
    return true;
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
      const theme = clean(body.theme, 60);
      if (name.length < 2) return err("Donne un nom à ton équipe.");
      if (!title || !artist) return err("Indique le titre et l'artiste de ta chanson.");
      if (!(size >= 1 && size <= s.max_size)) return err(`Une équipe compte de 1 à ${s.max_size} chanteurs.`);
      const th = s.themes.find((t) => t.id === theme && !t.joker);
      if (!th) return err("Choisis le thème de ta chanson.");
      const nameKey = normalize(name);
      if (this.nameTaken(nameKey)) return err("Ce nom d'équipe est déjà pris, choisis-en un autre.");
      const songKey = normalize(title) + "|" + normalize(artist);
      if (this.songTaken(songKey)) return err("Cette chanson est déjà prise par une autre équipe. Choisis-en une autre !");

      let status = "ajout";
      if (!walkin) status = this.counts().inscrits < s.cap ? "inscrit" : "attente";
      let code = randomCode();
      while (this.groupBy("code", code)) code = randomCode();
      this.sql.exec(
        `INSERT INTO groups (code, name, name_key, size, title, artist, song_key, theme, costume, contact, status, present, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        code, name, nameKey, size, title, artist, songKey, theme, costume, contact, status, walkin ? 1 : 0, Date.now()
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
        if (g.state !== "libre" && g.state !== "passe") return err("Vous êtes déjà appelés : va voir la régie.", 403);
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
        const theme = clean(body.theme ?? g.theme, 60);
        if (!title || !artist) return err("Indique le titre et l'artiste de ta chanson.");
        if (!(size >= 1 && size <= s.max_size)) return err(`Une équipe compte de 1 à ${s.max_size} chanteurs.`);
        if (!s.themes.find((t) => t.id === theme && !t.joker)) return err("Choisis le thème de ta chanson.");
        const songKey = normalize(title) + "|" + normalize(artist);
        if (this.songTaken(songKey, g.id)) return err("Cette chanson est déjà prise par une autre équipe. Choisis-en une autre !");
        const songChanged = songKey !== g.song_key;
        this.sql.exec(
          `UPDATE groups SET title=?, artist=?, song_key=?, theme=?, costume=?, contact=?, size=?,
             track = CASE WHEN ? THEN 'a_verifier' ELSE track END,
             track_note = CASE WHEN ? THEN '' ELSE track_note END
           WHERE id=?`,
          title, artist, songKey, theme, costume, contact, size, songChanged ? 1 : 0, songChanged ? 1 : 0, g.id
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
      return json({ ok: true, status: this.statusLite(g.id, s) });
    }
    m = path.match(/^\/api\/status\/(\d+)$/);
    if (m && method === "GET") {
      const st = this.statusLite(Number(m[1]), s);
      return st ? json(st) : err("Équipe introuvable.", 404);
    }

    // Écran de projection
    if (path === "/api/screen" && method === "GET") {
      const pack = (g) => {
        if (!g) return null;
        const t = s.themes.find((x) => x.id === g.theme);
        const pt = s.themes.find((x) => x.id === g.picked_theme);
        return { name: g.name, size: g.size, title: g.title, artist: g.artist, costume: g.costume,
          theme_name: t ? t.name : "", theme_color: t ? t.color : "#888",
          picked_name: pt ? pt.name : "", picked_color: pt ? pt.color : "" };
      };
      return json({
        title: s.title, place: s.place, date_text: s.date_text,
        checkin_open: s.checkin_open, walkins_open: s.walkins_open, public_url: s.public_url,
        scene: pack(this.scene()), next: this.queue().slice(0, 2).map(pack),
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
        const { admin_hash, admin_salt, ...settings } = s;
        return json({ settings, groups, counts: this.counts(), pool: this.poolStats(s) });
      }

      if (path === "/api/admin/settings" && method === "POST") {
        const bools = ["inscriptions_open", "checkin_open", "walkins_open", "include_waitlist", "include_walkins"];
        for (const k of bools) if (k in body) this.setSetting(k, !!body[k]);
        if ("title" in body) this.setSetting("title", clean(body.title, 60) || DEFAULTS.title);
        if ("place" in body) this.setSetting("place", clean(body.place, 60));
        if ("date_text" in body) this.setSetting("date_text", clean(body.date_text, 80));
        if ("public_url" in body) {
          const u = clean(body.public_url, 120);
          if (u && !/^https?:\/\/[^\s]+\.[^\s]+$/.test(u)) return err("Adresse invalide : elle doit commencer par https://");
          this.setSetting("public_url", u);
        }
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

      if (path === "/api/admin/themes" && method === "POST") {
        const list = Array.isArray(body.themes) ? body.themes : [];
        if (!list.length) return err("Il faut au moins un thème.");
        const out = [];
        const ids = new Set();
        for (const t of list) {
          const name = clean(t.name, 40);
          if (!name) return err("Chaque thème doit avoir un nom.");
          let id = t.id ? clean(t.id, 60) : slug(name);
          while (ids.has(id)) id += "-2";
          ids.add(id);
          const color = /^#[0-9a-fA-F]{6}$/.test(t.color || "") ? t.color : "#888888";
          out.push({ id, name, color, ...(t.joker ? { joker: true } : {}) });
        }
        if (!out.some((t) => !t.joker)) return err("Il faut au moins un thème hors Joker.");
        // On ne supprime pas un thème encore utilisé par une équipe
        const used = this.sql.exec("SELECT theme, COUNT(*) AS n FROM groups GROUP BY theme").toArray();
        for (const u of used) {
          if (!out.find((t) => t.id === u.theme && !t.joker)) {
            const old = s.themes.find((t) => t.id === u.theme);
            return err(`Impossible de retirer « ${old ? old.name : u.theme} » : ${u.n} équipe(s) l'ont choisi. Change d'abord leur thème.`);
          }
        }
        this.setSetting("themes", out);
        return json({ ok: true, themes: out });
      }

      // La roue (faite main) est tombée sur un thème : l'appli tire une équipe au hasard dans ce thème
      if (path === "/api/admin/pick" && method === "POST") {
        const theme = s.themes.find((t) => t.id === body.theme);
        if (!theme) return err("Thème inconnu.");
        const { pool, auto } = this.pool(s);
        const candidates = theme.joker ? pool : pool.filter((g) => g.theme === theme.id);
        if (!candidates.length) return err(`Plus personne de présent dans « ${theme.name} » : relance la roue.`, 409);
        const g = candidates[randInt(candidates.length)];
        this.enqueue(g.id, theme.id);
        return json({ ok: true, picked: { id: g.id, name: g.name }, auto });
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
        if (a === "track") {
          if (!TRACK.includes(body.value)) return err("Valeur inconnue.");
          this.sql.exec("UPDATE groups SET track=?, track_note=? WHERE id=?", body.value, body.value === "a_changer" ? clean(body.note, 200) : "", g.id);
        } else if (a === "present") {
          this.sql.exec("UPDATE groups SET present=? WHERE id=?", body.value ? 1 : 0, g.id);
        } else if (a === "status") {
          if (!STATUS.includes(body.value)) return err("Statut inconnu.");
          this.sql.exec("UPDATE groups SET status=? WHERE id=?", body.value, g.id);
        } else if (a === "queue") {
          if (g.state !== "libre") return err("Cette équipe est déjà dans la file ou déjà passée.");
          this.enqueue(g.id, null);
          this.sql.exec("UPDATE groups SET present=1 WHERE id=?", g.id);
        } else if (a === "unqueue") {
          // Remettre dans la roue (pas encore chanté)
          this.sql.exec("UPDATE groups SET state='libre', queue_pos=NULL, picked_theme=NULL WHERE id=?", g.id);
        } else if (a === "absent") {
          // Appelée mais pas là : retirée de la file, elle pourra être retirée si elle confirme à nouveau
          this.sql.exec("UPDATE groups SET state='libre', present=0, queue_pos=NULL, picked_theme=NULL WHERE id=?", g.id);
        } else if (a === "unpass") {
          this.sql.exec("UPDATE groups SET state='libre', passed_at=NULL WHERE id=?", g.id);
        } else if (a === "theme") {
          if (!s.themes.find((t) => t.id === body.value && !t.joker)) return err("Thème inconnu.");
          this.sql.exec("UPDATE groups SET theme=? WHERE id=?", body.value, g.id);
        } else if (a === "delete") {
          this.sql.exec("DELETE FROM groups WHERE id=?", g.id);
          if (g.status === "inscrit") this.promoteWaitlist();
        } else {
          return err("Action inconnue.");
        }
        return json({ ok: true });
      }

      if (path === "/api/admin/export.csv" && method === "GET") {
        const themeName = (id) => (s.themes.find((t) => t.id === id) || {}).name || id;
        const lab = { inscrit: "Inscrit", attente: "Liste d'attente", ajout: "Ajout sur place" };
        const trk = { a_verifier: "À vérifier", ok: "Piste OK", a_changer: "À changer" };
        const rows = this.sql.exec("SELECT * FROM groups ORDER BY theme, title").toArray();
        const esc = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
        const lines = [["Thème", "Titre", "Artiste", "Équipe", "Chanteurs", "Statut", "Piste", "Déguisement", "Contact", "Code"].map(esc).join(";")];
        for (const g of rows) lines.push([themeName(g.theme), g.title, g.artist, g.name, g.size, lab[g.status], trk[g.track], g.costume, g.contact, g.code].map(esc).join(";"));
        return new Response("﻿" + lines.join("\r\n"), {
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
        return json({ ok: true });
      }

      return err("Route admin inconnue.", 404);
    }

    return err("Route inconnue.", 404);
  }

  enqueue(id, pickedTheme) {
    const max = this.sql.exec("SELECT COALESCE(MAX(queue_pos), 0) AS m FROM groups").toArray()[0].m;
    this.sql.exec("UPDATE groups SET state='file', queue_pos=?, picked_theme=? WHERE id=?", max + 1, pickedTheme, id);
    // S'il n'y a personne sur scène, la 1re équipe de la file monte directement
    if (!this.scene()) {
      const first = this.queue()[0];
      if (first) this.sql.exec("UPDATE groups SET state='scene', queue_pos=NULL WHERE id=?", first.id);
    }
  }

  statusLite(id, s) {
    const g = this.groupBy("id", id);
    if (!g) return null;
    const idx = this.queue().findIndex((x) => x.id === g.id);
    return { id: g.id, name: g.name, present: !!g.present, state: g.state, queue_rank: idx >= 0 ? idx + 1 : null, status: g.status };
  }
}
