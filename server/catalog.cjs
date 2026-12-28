"use strict";
const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const crypto = require("node:crypto");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const fail = (status, message) => Object.assign(new Error(message), { status });
const gameId = /^[a-z0-9][a-z0-9_-]{0,95}$/;
const uuid = /^[a-f0-9-]{36}$/;
const packageName = /^[^/\\\x00-\x1f\x7f:<>|"*?]{1,180}\.(zip|7z|rar|tar\.gz|tgz|iso|dmg|exe|msi|pkg|appimage)$/i;
const isPackage = name => typeof name === "string" && packageName.test(name) && !name.startsWith(".") && !/[. ]$/.test(name) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name);
const validAppId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const now = () => new Date().toISOString();
const MAX_GAMES = 5000;
const MAX_PENDING = 30;

function createCatalog({ db, gamesDir, importOrigins = [], adminToken = "", fetchImpl = globalThis.fetch }) {
  fs.mkdirSync(gamesDir, { recursive: true, mode: 0o750 });
  const root = fs.realpathSync(gamesDir);
  const allowOrigins = new Set(importOrigins.map(raw => {
    const origin = new URL(raw);
    if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash)
      throw Error("ARKV2_IMPORT_ORIGINS must contain HTTPS origins.");
    return origin.origin;
  }));
  if (adminToken && (adminToken.length < 24 || adminToken.length > 512)) throw Error("ARKV2_ADMIN_TOKEN must contain 24–512 characters.");
  db.exec(`CREATE TABLE IF NOT EXISTS catalog_jobs (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game_id TEXT NOT NULL, title TEXT NOT NULL, state TEXT NOT NULL, bytes INTEGER NOT NULL DEFAULT 0,
    total INTEGER, error TEXT, created TEXT NOT NULL, updated TEXT NOT NULL,
    file_name TEXT, file_size INTEGER, file_mtime REAL
  ); CREATE INDEX IF NOT EXISTS catalog_jobs_user ON catalog_jobs(user_id, created);
  UPDATE catalog_jobs SET state='queued', bytes=0, error=NULL WHERE state='preparing';`);
  const columns = new Set(db.prepare("PRAGMA table_info(catalog_jobs)").all().map(row => row.name));
  if (!columns.has("transfer_state")) db.exec("ALTER TABLE catalog_jobs ADD COLUMN transfer_state TEXT");
  if (!columns.has("transferred_bytes")) db.exec("ALTER TABLE catalog_jobs ADD COLUMN transferred_bytes INTEGER NOT NULL DEFAULT 0");
  db.exec("UPDATE catalog_jobs SET transfer_state='interrupted' WHERE transfer_state='sending'");
  const activeTransfers = new Set();
  let stopped = false, running = null, activeController = null, scheduled = false;
  function localFile(name) {
    if (!isPackage(name)) return null;
    try {
      const file = path.join(root, name);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0) return null;
      return { file, stat };
    } catch (e) { if (e.code === "ENOENT") return null; throw e; }
  }
  function parseManifest() {
    const manifestPath = path.join(root, "catalog.json");
    let data;
    try {
      const st = fs.lstatSync(manifestPath);
      if (!st.isFile() || st.isSymbolicLink() || st.size > 1024 * 1024) throw Error();
      data = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return [];
      throw fail(503, "Invalid catalog.json. Check the server catalog configuration.");
    }
    if (!data || !Array.isArray(data.games) || data.games.length > MAX_GAMES) throw fail(503, "Invalid catalog.json games list.");
    const seenIds = new Set(), seenFiles = new Set();
    return data.games.map(row => {
      if (!row || typeof row.id !== "string" || !gameId.test(row.id) || !isPackage(row.file) ||
          typeof row.title !== "string" || !row.title.trim() || row.title.length > 200 ||
          seenIds.has(row.id) || seenFiles.has(row.file.toLowerCase()))
        throw fail(503, "Invalid or duplicate catalog entry.");
      seenIds.add(row.id); seenFiles.add(row.file.toLowerCase());
      let source = null;
      if (row.source) {
        try {
          const url = new URL(row.source.url);
          if (!allowOrigins.has(url.origin) || url.username || url.password || url.hash ||
              !Number.isSafeInteger(row.source.bytes) || row.source.bytes <= 0 ||
              row.source.bytes > 1024 ** 4 || !/^[a-f0-9]{64}$/i.test(row.source.sha256)) throw Error();
          source = { url: url.href, bytes: row.source.bytes, sha256: row.source.sha256.toLowerCase() };
        } catch { throw fail(503, "Invalid or non-allowlisted import source in catalog.json."); }
      }
      return { id: row.id, title: row.title.trim(), file: row.file, source,
        steamAppId: validAppId(row.steamAppId) ? Number(row.steamAppId) : null,
        description: typeof row.description === "string" ? row.description.slice(0, 2000) : "",
        platform: typeof row.platform === "string" ? row.platform.slice(0, 50) : null };
    });
  }
  function entries() {
    const configured = parseManifest();
    const seen = new Set(configured.map(e => e.file.toLowerCase()));
    const ids = new Set(configured.map(e => e.id));
    const directory = fs.opendirSync(root);
    try {
      for (let item; configured.length < MAX_GAMES && (item = directory.readSync()); ) {
        if (!item.isFile() || !isPackage(item.name) || seen.has(item.name.toLowerCase())) continue;
        const id = "local-" + digest(item.name).slice(0, 32);
        if (ids.has(id)) continue;
        configured.push({ id, title: item.name.replace(/\.(tar\.gz|[^.]+)$/i, ""), file: item.name,
          source: null, steamAppId: null, description: "", platform: null });
      }
    } finally { directory.closeSync(); }
    return configured.sort((a, b) => a.title.localeCompare(b.title));
  }
  function present(entry) {
    const file = localFile(entry.file);
    return { id: entry.id, title: entry.title, fileName: entry.file, description: entry.description,
      platform: entry.platform, steamAppId: entry.steamAppId, bytes: file?.stat.size ?? entry.source?.bytes ?? null,
      state: file ? (entry.source && file.stat.size !== entry.source.bytes ? "missing" : "available") : entry.source ? "onDemand" : "missing" };
  }
  function list() { return entries().map(present); }
  function find(id) {
    if (!gameId.test(id || "")) throw fail(400, "Invalid game ID.");
    const item = entries().find(entry => entry.id === id);
    if (!item) throw fail(404, "Game not found in the server catalog.");
    return item;
  }
  function jobView(row) {
    return { id: row.id, gameId: row.game_id, title: row.title, state: row.state, bytes: row.bytes,
      total: row.total, error: row.error, created: row.created, updated: row.updated,
      fileName: row.file_name, transferState: row.transfer_state, transferredBytes: row.transferred_bytes };
  }
  function job(id, userId) {
    if (!uuid.test(id)) throw fail(404, "Request not found.");
    const row = db.prepare("SELECT * FROM catalog_jobs WHERE id=? AND user_id=?").get(id, userId);
    if (!row) throw fail(404, "Request not found.");
    return row;
  }
  function markReady(id, entry, info) {
    db.prepare(`UPDATE catalog_jobs SET state='ready', bytes=?, total=?, file_name=?, file_size=?,
      file_mtime=?, updated=?, error=NULL WHERE id=? AND state IN ('queued','preparing')`)
      .run(info.stat.size, info.stat.size, entry.file, info.stat.size, info.stat.mtimeMs, now(), id);
  }
  function request(user, id) {
    const entry = find(id);
    const existing = db.prepare("SELECT * FROM catalog_jobs WHERE user_id=? AND game_id=? AND state IN ('queued','preparing') ORDER BY created DESC LIMIT 1").get(user.id, id);
    if (existing) return jobView(existing);
    const file = localFile(entry.file);
    if (file && entry.source && file.stat.size !== entry.source.bytes) throw fail(409, "Existing package does not match the operator manifest. Contact the administrator.");
    if (!file && !entry.source) throw fail(409, "File is not available on the server.");
    if (!file && db.prepare("SELECT COUNT(*) AS n FROM catalog_jobs WHERE state IN ('queued','preparing')").get().n >= MAX_PENDING)
      throw fail(429, "Server download queue is full.");
    const requestId = crypto.randomUUID();
    // Bound the request history, never delete an active request.
    db.prepare(`DELETE FROM catalog_jobs WHERE user_id=? AND id IN (
      SELECT id FROM catalog_jobs WHERE user_id=? AND state NOT IN ('queued','preparing') AND COALESCE(transfer_state,'') != 'sending' ORDER BY created DESC LIMIT -1 OFFSET 199
    )`).run(user.id, user.id);
    db.prepare("INSERT INTO catalog_jobs (id,user_id,game_id,title,state,bytes,total,created,updated) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(requestId, user.id, id, entry.title, "queued", 0, file?.stat.size ?? entry.source.bytes, now(), now());
    if (file) markReady(requestId, entry, file);
    else schedule();
    return jobView(job(requestId, user.id));
  }
  function cancel(row) {
    if (!["queued", "preparing"].includes(row.state)) throw fail(409, "Request is not awaiting preparation.");
    db.prepare("UPDATE catalog_jobs SET state='cancelled', updated=? WHERE id=?").run(now(), row.id);
    if (running?.id === row.id) activeController?.abort();
    return jobView(db.prepare("SELECT * FROM catalog_jobs WHERE id=?").get(row.id));
  }
  async function prepare(row) {
    const controller = new AbortController();
    activeController = controller;
    const timeout = setTimeout(() => controller.abort(), 24 * 60 * 60 * 1000);
    const temp = path.join(root, ".ark-import-" + row.id + ".part");
    try {
      const entry = find(row.game_id);
      const file = localFile(entry.file);
      if (file) {
        if (entry.source && file.stat.size !== entry.source.bytes) throw Error("Existing package size mismatch.");
        markReady(row.id, entry, file); return;
      }
      if (!entry.source) throw Error("Import source unavailable.");
      // URL/length/hash are controlled by the local operator, never by clients.
      const source = entry.source;
      const response = await fetchImpl(source.url, { redirect: "error", signal: controller.signal, headers: { "Accept-Encoding": "identity" } });
      if (!response.ok || response.status !== 200 || !response.body) throw Error("Source did not return a file.");
      const declared = response.headers.get("content-length");
      if (declared !== null && Number(declared) !== source.bytes) { await response.body.cancel(); throw Error("Unexpected source size."); }
      const hash = crypto.createHash("sha256");
      let bytes = 0, last = 0;
      const counter = new Transform({ transform(chunk, _, cb) {
        bytes += chunk.length;
        if (bytes > source.bytes) return cb(Error("Import size exceeded."));
        hash.update(chunk);
        if (Date.now() - last >= 1000) {
          last = Date.now();
          if (!stopped) db.prepare("UPDATE catalog_jobs SET bytes=?,updated=? WHERE id=? AND state='preparing'").run(bytes, now(), row.id);
        }
        cb(null, chunk);
      } });
      await pipeline(Readable.fromWeb(response.body), counter, fs.createWriteStream(temp, { flags: "wx", mode: 0o640 }), { signal: controller.signal });
      if (bytes !== source.bytes || hash.digest("hex") !== source.sha256) throw Error("Import integrity check failed.");
      if (stopped || controller.signal.aborted) throw Error("Import cancelled.");
      // Exclusive publish; never replace the operator's existing package.
      await fsp.link(temp, path.join(root, entry.file));
      const info = localFile(entry.file);
      markReady(row.id, entry, info);
    } catch {
      controller.abort();
      if (!stopped) db.prepare("UPDATE catalog_jobs SET state='failed',error=?,updated=? WHERE id=? AND state='preparing'")
        .run("Preparation failed. Check source, checksum, server storage and permissions.", now(), row.id);
    } finally {
      clearTimeout(timeout);
      await fsp.unlink(temp).catch(() => {});
      activeController = null;
    }
  }
  function schedule() {
    if (stopped || running || scheduled) return;
    scheduled = true;
    setImmediate(async () => {
      scheduled = false;
      if (stopped || running) return;
      const row = db.prepare("SELECT * FROM catalog_jobs WHERE state='queued' ORDER BY created,id LIMIT 1").get();
      if (!row) return;
      running = row;
      db.prepare("UPDATE catalog_jobs SET state='preparing',updated=? WHERE id=?").run(now(), row.id);
      // Clean partial files left by a previous interrupted process.
      try { await fsp.unlink(path.join(root, ".ark-import-" + row.id + ".part")); } catch {}
      if (!stopped && db.prepare("SELECT state FROM catalog_jobs WHERE id=?").get(row.id)?.state === "preparing") await prepare(row);
      running = null;
      schedule();
    });
  }
  async function sendFile(req, res, row) {
    if (row.state !== "ready") throw fail(409, "Request is not ready.");
    const entry = find(row.game_id);
    const current = entry.file === row.file_name && localFile(entry.file);
    if (!current || current.stat.size !== row.file_size || current.stat.mtimeMs !== row.file_mtime)
      throw fail(409, "Package changed. Create a new download request.");
    const transfer = req.method !== "HEAD";
    if (transfer && (activeTransfers.size >= 4 || activeTransfers.has(row.id))) throw fail(429, "Server transfer limit reached. Retry later.");
    if (transfer) activeTransfers.add(row.id);
    let handle;
    let sent = 0;
    let transferStarted = false;
    try {
      handle = await fsp.open(current.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== row.file_size || stat.mtimeMs !== row.file_mtime)
        throw fail(409, "Package changed. Create a new download request.");
      if (entry.source && entry.source.bytes !== stat.size) throw fail(409, "Package no longer matches the operator manifest.");
      const hash = entry.source?.sha256 || null;
      res.writeHead(200, {
        "Content-Type": "application/octet-stream", "Content-Length": stat.size,
        "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(entry.file).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16)),
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        ...(hash ? { "X-ArkV2-SHA256": hash } : {})
      });
      if (req.method === "HEAD") { res.end(); return; }
      transferStarted = true;
      db.prepare("UPDATE catalog_jobs SET transfer_state='sending',transferred_bytes=0,updated=? WHERE id=?").run(now(), row.id);
      let last = 0;
      const progress = new Transform({ transform(chunk, _, cb) {
        sent += chunk.length;
        if (Date.now() - last >= 1000) {
          last = Date.now();
          db.prepare("UPDATE catalog_jobs SET transferred_bytes=?,updated=? WHERE id=?").run(sent, now(), row.id);
        }
        cb(null, chunk);
      } });
      await pipeline(handle.createReadStream({ autoClose: false }), progress, res);
      db.prepare("UPDATE catalog_jobs SET transfer_state='sent',transferred_bytes=?,updated=? WHERE id=?").run(sent, now(), row.id);
    } catch (error) {
      if (transferStarted) db.prepare("UPDATE catalog_jobs SET transfer_state='interrupted',transferred_bytes=?,updated=? WHERE id=?").run(sent, now(), row.id);
      throw error;
    } finally {
      if (transfer) activeTransfers.delete(row.id);
      if (handle) await handle.close().catch(() => {});
    }
  }
  function requireAdmin(req) {
    if (!adminToken) throw fail(503, "Administration disabled: configure ARKV2_ADMIN_TOKEN.");
    const token = /^Bearer (.{24,512})$/.exec(req.headers.authorization || "")?.[1];
    if (!token || !crypto.timingSafeEqual(Buffer.from(digest(token)), Buffer.from(digest(adminToken))))
      throw fail(401, "Invalid administration token.");
  }
  async function handle({ req, res, route, requireUser, body, json }) {
    const method = req.method;
    if (route === "/ark/v1/catalog" && method === "GET") {
      requireUser(req); json(res, 200, { games: list() }); return true;
    }
    if (route === "/ark/v1/jobs") {
      const user = requireUser(req);
      if (method === "GET") { json(res, 200, { jobs: db.prepare("SELECT * FROM catalog_jobs WHERE user_id=? ORDER BY created DESC LIMIT 200").all(user.id).map(jobView) }); return true; }
      if (method === "POST") { const { gameId } = await body(req, 4096); json(res, 201, { job: request(user, gameId) }); return true; }
    }
    const match = /^\/ark\/v1\/jobs\/([a-f0-9-]{36})(\/file)?$/.exec(route);
    if (match) {
      const row = job(match[1], requireUser(req).id);
      if (match[2] && ["GET","HEAD"].includes(method)) { await sendFile(req, res, row); return true; }
      if (!match[2] && method === "GET") { json(res, 200, { job: jobView(row) }); return true; }
      if (!match[2] && method === "DELETE") { json(res, 200, { job: cancel(row) }); return true; }
    }
    if (route === "/ark/v1/admin/catalog" && method === "GET") {
      requireAdmin(req);
      json(res, 200, { games: list(), jobs: db.prepare("SELECT catalog_jobs.*,users.username FROM catalog_jobs JOIN users ON user_id=users.id ORDER BY created DESC LIMIT 200").all().map(row => ({ ...jobView(row), username: row.username })) });
      return true;
    }
    const adminMatch = /^\/ark\/v1\/admin\/jobs\/([a-f0-9-]{36})$/.exec(route);
    if (adminMatch && method === "DELETE") {
      requireAdmin(req);
      const row = db.prepare("SELECT * FROM catalog_jobs WHERE id=?").get(adminMatch[1]);
      if (!row) throw fail(404, "Request not found.");
      json(res, 200, { job: cancel(row) }); return true;
    }
    return false;
  }
  schedule();
  return { handle, stop() { stopped = true; activeController?.abort(); } };
}
module.exports = { createCatalog, isPackage };
