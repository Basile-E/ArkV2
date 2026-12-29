"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { DatabaseSync } = require("node:sqlite");
const { within } = require("./discovery.cjs");
const { createCatalog } = require("./catalog.cjs");
const { lanRequestAllowed } = require("./network.cjs");
const scrypt = promisify(crypto.scrypt);

const APP_ORIGINS = new Set([
  "http://localhost:5173", "http://127.0.0.1:5173",
  "http://localhost:46859", "http://127.0.0.1:46859"
]);
const MAX_BODY = 2 * 1024 * 1024;
const SESSION_MS = 24 * 60 * 60 * 1000;
const USER_RE = /^[a-z0-9][a-z0-9_.-]{2,31}$/;
const fail = (status, message) => Object.assign(new Error(message), { status });
const tokenHash = token => crypto.createHash("sha256").update(token).digest("hex");

async function passwordHash(password, salt) {
  return (await scrypt(password, salt, 64)).toString("hex");
}
function safeEqual(a, b) {
  const x = Buffer.from(a, "hex"), y = Buffer.from(b, "hex");
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function inputPassword(value) {
  if (typeof value !== "string" || value.length < 12 || value.length > 256)
    throw fail(400, "Password must contain 12–256 characters.");
  return value;
}
function json(res, status, value, head = false) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(head ? undefined : JSON.stringify(value));
}
async function body(req, limit = MAX_BODY) {
  if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || ""))
    throw fail(415, "Expected application/json.");
  if (Number(req.headers["content-length"]) > limit) throw fail(413, "Request too large.");
  const parts = [];
  let size = 0;
  const timer = setTimeout(() => req.destroy(), 15000);
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw fail(413, "Request too large.");
      parts.push(chunk);
    }
  } finally { clearTimeout(timer); }
  try {
    const data = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw Error();
    return data;
  } catch { throw fail(400, "Invalid JSON object."); }
}

function createServer({ dataDir, publicDir, allowRegistration = false,
  version = require("./version.json").version, gamesDir = path.join(dataDir, "games"),
  additionalGamesDirs = [], adminToken = "", importOrigins = [], fetchImpl, updateRegistration, releaseTag = "dev", lanMode = false }) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(publicDir, { recursive: true });
  fs.mkdirSync(gamesDir, { recursive: true, mode: 0o750 });
  const publicRoot = fs.realpathSync(publicDir), gamesRoot = fs.realpathSync(gamesDir);
  const dataRoot = fs.realpathSync(dataDir);
  if (!Array.isArray(additionalGamesDirs) || additionalGamesDirs.length > 30) throw Error("Invalid game folders.");
  const roots = [gamesRoot];
  for (const candidate of additionalGamesDirs) {
    if (typeof candidate !== "string" || !path.isAbsolute(candidate)) throw Error("Game folders must be absolute.");
    // Removable disks may be temporarily offline; retain their configuration.
    let real; try { real = fs.realpathSync(candidate); } catch (e) { if (e.code === "ENOENT") continue; throw e; }
    if (!fs.statSync(real).isDirectory()) throw Error("Game folder is not a directory.");
    if (!roots.includes(real)) roots.push(real);
  }
  for (const directory of roots) {
    if (directory === publicRoot || within(publicRoot, directory) || within(directory, publicRoot) ||
        directory === dataRoot || within(directory, dataRoot) ||
        (directory !== gamesRoot && within(dataRoot, directory)))
      throw Error("Game folders must be separate from public and private server data.");
  }
  const extraRoots = roots.slice(1).filter(dir => !roots.some(other => other !== dir && within(other, dir)));
  if (extraRoots.some(dir => within(dir, gamesRoot))) throw Error("Additional folders cannot contain the primary folder.");
  const db = new DatabaseSync(path.join(dataDir, "arkv2.sqlite"));
  db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
  db.exec("CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);"
    + "CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);"
    + "CREATE TABLE IF NOT EXISTS snapshots (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, document TEXT NOT NULL, updated TEXT NOT NULL);");
  const catalog = createCatalog({ db, gamesDir, additionalGamesDirs: extraRoots, adminToken, importOrigins, fetchImpl });
  const dummySalt = crypto.randomBytes(16).toString("hex");
  let activeAuthentication = 0;
  const attempts = new Map();
  function throttle(req) {
    const now = Date.now();
    for (const [key, value] of attempts) if (value.reset <= now) attempts.delete(key);
    const key = req.socket.remoteAddress || "unknown";
    if (!attempts.has(key) && attempts.size >= 10000) throw fail(429, "Try again later.");
    const current = attempts.get(key) || { count: 0, reset: now + 60_000 };
    if (++current.count > 10 || activeAuthentication >= 4) throw fail(429, "Try again later.");
    attempts.set(key, current);
  }
  function newSession(user) {
    db.prepare("DELETE FROM sessions WHERE expires <= ?").run(Date.now());
    const token = crypto.randomBytes(32).toString("hex");
    db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(tokenHash(token), user.id, Date.now() + SESSION_MS);
    return { token, user: { id: user.id, username: user.username } };
  }
  function requireUser(req) {
    const match = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || "");
    if (!match) throw fail(401, "Sign in first.");
    const digest = tokenHash(match[1]);
    const user = db.prepare("SELECT users.id, users.username FROM users JOIN sessions ON sessions.user_id = users.id WHERE sessions.token = ? AND sessions.expires > ?").get(digest, Date.now());
    if (!user) throw fail(401, "Session expired. Sign in again.");
    return { ...user, digest };
  }
  // Anonymous per-device capability, not a login or a shared guest account.
  // Never authorize account snapshots or administration with this token.
  function requireCatalogUser(req, create = false) {
    const guest = /^Bearer guest-([a-f0-9]{64})$/.exec(req.headers.authorization || "");
    if (!guest) return requireUser(req);
    const id = "guest-" + tokenHash(guest[1]);
    let user = db.prepare("SELECT id, username FROM users WHERE id=?").get(id);
    if (!user && create) {
      throttle(req);
      const username = id;
      db.prepare("INSERT OR IGNORE INTO users VALUES (?,?,?,?)").run(id, username, crypto.randomBytes(16).toString("hex"), crypto.randomBytes(64).toString("hex"));
      user = { id, username };
    }
    return user || { id, username: "guest" };
  }
  // Serve only the operator's public files. No upstream proxy, no open redirects, no secrets.
  function servePublic(req, res, url) {
    const route = decodeURIComponent(url.pathname);
    if (!/^\/(?:json|app\/json|app\/launch|api\/proxy|api\/metadata|retro\/metadata|language|v3\/verifiedgames|v2\/image|covers|files|plugins)(?:\/|$)/.test(route)) return false;
    if (!/^\/[a-zA-Z0-9_.\/-]+$/.test(route) || route.split("/").some(part => part === ".." || part === ".")) throw fail(400, "Invalid path.");
    let relative = route.slice(1);
    // Parameter-dependent metadata must be provisioned under a unique filename.
    if (url.search) {
      const pairs = [...url.searchParams.entries()].sort(([a],[b]) => a.localeCompare(b));
      const key = crypto.createHash("sha256").update(JSON.stringify(pairs)).digest("hex");
      relative += "/" + key;
    }
    const root = fs.realpathSync(publicDir);
    let file;
    for (const candidate of [relative + ".json", relative]) {
      try {
        const real = fs.realpathSync(path.join(root, candidate));
        if (real.startsWith(root + path.sep) && fs.statSync(real).isFile()) { file = real; break; }
      } catch {}
    }
    if (!file) return false;
    const types = { ".json":"application/json", ".png":"image/png", ".jpg":"image/jpeg",
      ".jpeg":"image/jpeg", ".webp":"image/webp", ".gif":"image/gif", ".zip":"application/zip" };
    res.writeHead(200, {
      "Content-Type": types[path.extname(file)] || "application/octet-stream",
      "Content-Length": fs.statSync(file).size,
      "X-Content-Type-Options": "nosniff"
    });
    if (req.method === "HEAD") res.end();
    else {
      const stream = fs.createReadStream(file);
      stream.on("error", () => res.destroy());
      res.on("close", () => stream.destroy());
      stream.pipe(res);
    }
    return true;
  }
  const server = http.createServer({ requestTimeout: 24 * 60 * 60 * 1000, headersTimeout: 10000 }, async (req, res) => {
    req.setTimeout(15000, () => req.destroy());
    try {
      const url = new URL(req.url, "http://arkv2.invalid");
      const route = url.pathname;
      if (lanMode && !lanRequestAllowed(req, route))
        throw fail(403, "LAN access is limited to private IPv4 clients. Administration is available on the server PC only.");
      const origin = req.headers.origin;
      const ownOrigin = origin && (origin === "http://" + req.headers.host || origin === "https://" + req.headers.host);
      if (origin && !APP_ORIGINS.has(origin) && !ownOrigin) throw fail(403, "Origin not allowed.");
      if (origin) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-ArkV2-Version, X-Ascendara-Version, X-Client");
        res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, DELETE, OPTIONS");
      }
      if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
      const read = req.method === "GET" || req.method === "HEAD";
      if (read && (route === "/" || route === "/health")) {
        return json(res, 200, { service: "ArkV2", appVer: version,
          registrationEnabled: allowRegistration, catalog: true, releaseTag, localAdminOnly: lanMode }, req.method === "HEAD");
      }
      if (req.method === "POST" && ["/ark/v1/register", "/ark/v1/login"].includes(route)) {
        throttle(req);
        activeAuthentication++;
        try {
          const values = await body(req, 4096);
          const username = typeof values.username === "string" ? values.username.trim().toLowerCase() : "";
          if (!USER_RE.test(username)) throw fail(400, "Use a 3–32 character username (letters, numbers, . _ -).");
          const password = inputPassword(values.password);
          if (route.endsWith("/register")) {
            if (!allowRegistration) throw fail(403, "Registration is disabled on this server.");
            const user = { id: crypto.randomUUID(), username };
            const salt = crypto.randomBytes(16).toString("hex");
            const hash = await passwordHash(password, salt);
            try { db.prepare("INSERT INTO users VALUES (?, ?, ?, ?)").run(user.id, username, salt, hash); }
            catch (err) {
              if (String(err.message).includes("UNIQUE")) throw fail(409, "Username unavailable.");
              throw err;
            }
            return json(res, 201, newSession(user));
          }
          const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
          const hash = await passwordHash(password, user?.salt || dummySalt);
          if (!user || !safeEqual(hash, user.hash)) throw fail(401, "Invalid username or password.");
          return json(res, 200, newSession(user));
        } finally { activeAuthentication--; }
      }
      if (route === "/ark/v1/me" && req.method === "GET") {
        const { id, username } = requireUser(req);
        return json(res, 200, { user: { id, username } });
      }
      if (route === "/ark/v1/logout" && req.method === "POST") {
        const user = requireUser(req);
        db.prepare("DELETE FROM sessions WHERE token = ?").run(user.digest);
        return json(res, 200, { success: true });
      }
      if (route === "/ark/v1/snapshot") {
        const user = requireUser(req);
        if (req.method === "GET") {
          const record = db.prepare("SELECT document, updated FROM snapshots WHERE user_id = ?").get(user.id);
          return json(res, 200, { snapshot: record ? JSON.parse(record.document) : null, updated: record?.updated || null });
        }
        if (req.method === "PUT") {
          const { snapshot } = await body(req);
          if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) throw fail(400, "Expected a snapshot object.");
          const updated = new Date().toISOString();
          db.prepare("INSERT INTO snapshots VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET document=excluded.document, updated=excluded.updated").run(user.id, JSON.stringify(snapshot), updated);
          return json(res, 200, { updated });
        }
        if (req.method === "DELETE") {
          db.prepare("DELETE FROM snapshots WHERE user_id = ?").run(user.id);
          return json(res, 200, { success: true });
        }
      }
      if (route === "/ark/v1/admin/settings" && ["GET","PUT"].includes(req.method)) {
        catalog.requireAdmin(req);
        if (req.method === "PUT") {
          if (typeof updateRegistration !== "function") throw fail(403, "Registration is managed by the server configuration.");
          const values = await body(req, 4096);
          if (typeof values.registrationEnabled !== "boolean") throw fail(400, "Expected a boolean registration setting.");
          updateRegistration(values.registrationEnabled);
          allowRegistration = values.registrationEnabled;
        }
        return json(res, 200, { registrationEnabled: allowRegistration,
          canChangeRegistration: typeof updateRegistration === "function", releaseTag });
      }
      if (await catalog.handle({ req, res, route, requireUser, requireCatalogUser, body, json })) return;
      if (read && ["/admin", "/admin.js", "/admin.css", "/admin-icon.png"].includes(route)) {
        const file = route === "/admin" ? "admin.html" : route.slice(1);
        const content = fs.readFileSync(path.join(__dirname, "dashboard", file));
        res.writeHead(200, {
          "Content-Type": file.endsWith(".html") ? "text/html; charset=utf-8" : file.endsWith(".js") ? "application/javascript; charset=utf-8" : file.endsWith(".png") ? "image/png" : "text/css; charset=utf-8",
          "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
          "Referrer-Policy": "no-referrer"
        });
        res.end(req.method === "HEAD" ? undefined : content);
        return;
      }
      if (read && servePublic(req, res, url)) return;
      return json(res, 404, { error: "Endpoint or operator-provided dataset unavailable." }, req.method === "HEAD");
    } catch (error) {
      if (!res.headersSent && !res.destroyed) json(res, error.status || 500, { error: error.status ? error.message : "Server error." });
      else res.destroy();
    }
  });
  server.addGamesRoot = catalog.addRoot;
  server.on("close", () => { catalog.stop(); db.close(); });
  return server;
}
if (require.main === module) {
  const server = createServer({
    dataDir: process.env.ARKV2_DATA_DIR || path.join(__dirname, "data"),
    publicDir: process.env.ARKV2_PUBLIC_DIR || path.join(__dirname, "public"),
    allowRegistration: process.env.ARKV2_ALLOW_REGISTRATION === "1",
    version: process.env.ARKV2_APP_VERSION || require("./version.json").version,
    releaseTag: process.env.ARKV2_RELEASE_TAG || require("./version.json").version,
    gamesDir: process.env.ARKV2_GAMES_DIR || path.join(__dirname, "games"),
    additionalGamesDirs: JSON.parse(process.env.ARKV2_ADDITIONAL_GAMES_DIRS || "[]"),
    adminToken: process.env.ARKV2_ADMIN_TOKEN || "",
    importOrigins: (process.env.ARKV2_IMPORT_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean)
  });
  server.listen(Number(process.env.PORT || 8787), process.env.HOST || "127.0.0.1", () => console.log("ArkV2 server ready."));
}
module.exports = { createServer };
