"use strict";
const { createHash } = require("node:crypto");
const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 32);
const clean = (s, n = 100) =>
  typeof s === "string" ? s.trim().slice(0, n) : "";
const tags = (s) =>
  [
    ...new Set(
      (Array.isArray(s) ? s : [s]).map((x) => clean(x, 40)).filter(Boolean),
    ),
  ].slice(0, 16);
const invalid = (message) => {
  throw Object.assign(Error(message), { status: 400 });
};
function createSources({
  db,
  allowOrigins,
  fetchImpl,
  signal,
  isPackage,
  busy,
}) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS ark_sources(url TEXT PRIMARY KEY, snapshot TEXT NOT NULL, updated INTEGER, error TEXT)",
  );
  const cache = new Map(),
    pending = new Set();
  function allowed(value) {
    try {
      const u = new URL(value);
      if (
        typeof value === "string" &&
        value.length <= 2048 &&
        u.protocol === "https:" &&
        allowOrigins.has(u.origin) &&
        !u.username &&
        !u.password &&
        !u.hash
      )
        return u.href;
    } catch {}
    return null;
  }
  function urlOf(value) {
    return (
      allowed(value) ||
      invalid(
        "Autorise d’abord cette origine HTTPS dans la configuration du serveur.",
      )
    );
  }
  for (const row of db
    .prepare("SELECT * FROM ark_sources ORDER BY rowid")
    .all()) {
    const data = JSON.parse(row.snapshot);
    cache.set(row.url, { ...data, updated: row.updated, error: row.error });
  }
  async function read(url) {
    const res = await fetchImpl(urlOf(url), {
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    });
    if (!res.ok) invalid("Source HTTP " + res.status);
    const chunks = [];
    let bytes = 0;
    for await (const chunk of res.body) {
      if ((bytes += chunk.length) > 8 * 1024 * 1024)
        invalid("Index supérieur à 8 Mio.");
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      invalid("JSON illisible.");
    }
  }
  function info(row, url) {
    const rating =
      typeof row.rating === "object" ? row.rating?.average : row.rating;
    return {
      name: clean(row.name) || new URL(url).hostname,
      url,
      description: clean(row.description, 350),
      categories: tags(row.categories),
      platforms: tags(row.platforms),
      trusted: Array.isArray(row.status) && row.status.includes("Trusted"),
      rating:
        Number.isFinite(rating) && rating >= 0 && rating <= 5 ? rating : null,
      votes: Number.isSafeInteger(row.rating?.total) ? row.rating.total : null,
      count: Number.isSafeInteger(row.count ?? row.downloadCount)
        ? (row.count ?? row.downloadCount)
        : null,
    };
  }
  function parse(data, url) {
    const rows = data?.downloads ?? data?.games ?? data;
    if (!Array.isArray(rows) || !rows.length || rows.length > 5000)
      invalid("Index attendu : 1 à 5 000 jeux.");
    const meta = info(data, url),
      games = [],
      hosts = new Set();
    for (const row of rows) {
      const title = clean(row?.game || row?.title || row?.name, 200);
      if (!title) invalid("Titre de jeu absent.");
      const links = [
        row.source?.url,
        row.url,
        ...(Array.isArray(row.uris) ? row.uris : []),
        ...Object.values(row.download_links || {}).flat(),
      ].filter(Boolean);
      const bytes = row.source?.bytes ?? row.bytes ?? row.sizeBytes;
      const sha = clean(row.source?.sha256 ?? row.sha256, 65).toLowerCase();
      const link = links
        .map(allowed)
        .find(
          (u) =>
            u &&
            isPackage(
              clean(
                row.file ||
                  row.fileName ||
                  new URL(u).pathname.split("/").pop(),
                250,
              ),
            ),
        );
      for (const value of links)
        try {
          const u = new URL(value);
          if (u.protocol === "https:" && hosts.size < 12) hosts.add(u.hostname);
        } catch {}
      let source = null,
        file = "";
      if (
        link &&
        Number.isSafeInteger(bytes) &&
        bytes > 0 &&
        bytes <= 1024 ** 4 &&
        /^[a-f0-9]{64}$/.test(sha)
      ) {
        const name = clean(
          row.file || row.fileName || new URL(link).pathname.split("/").pop(),
          250,
        );
        if (isPackage(name) && name.length <= 184) {
          file =
            "ark-" +
            sha.slice(0, 32) +
            name.match(/\.(?:tar\.gz|[^.]+)$/i)[0].toLowerCase();
          source = { url: link, bytes, sha256: sha };
        }
      }
      const platform = clean(row.platform, 50),
        version = clean(row.version, 60);
      const steamAppId = Number(row.steamAppId || row.steamId);
      const id =
        "idx-" +
        hash(
          JSON.stringify([
            title.normalize("NFC").toLowerCase(),
            platform.toLowerCase(),
            version,
          ]),
        );
      games.push({
        id,
        title,
        source,
        file,
        platform,
        version,
        description: clean(row.description, 1000),
        categories: tags(row.categories || row.category || row.genres),
        steamAppId:
          Number.isSafeInteger(steamAppId) && steamAppId > 0
            ? steamAppId
            : null,
      });
    }
    meta.categories = tags([
      ...meta.categories,
      ...games.flatMap((g) => g.categories),
    ]);
    meta.platforms = tags([...meta.platforms, ...games.map((g) => g.platform)]);
    return {
      meta: {
        ...meta,
        hosts: [...hosts],
        count: games.length,
        ready: games.filter((g) => g.source).length,
      },
      games,
    };
  }
  function list() {
    return Array.from(cache, ([url, s]) => ({
      ...s.meta,
      updated: s.updated,
      error: allowed(url) ? s.error : "Origine désactivée",
    }));
  }
  let mergedCache;
  function entries() {
    if (mergedCache) return mergedCache;
    const merged = new Map();
    for (const [url, s] of cache) {
      if (!allowed(url)) continue;
      for (const game of s.games) {
        const source = allowed(game.source?.url) ? game.source : null;
        const old = merged.get(game.id);
        const item = old?.source
          ? old
          : {
              ...game,
              source,
              file: source ? game.file : "",
              indexName: s.meta.name,
            };
        merged.set(game.id, {
          ...item,
          description: item.description || old?.description || game.description,
          steamAppId: item.steamAppId || old?.steamAppId || game.steamAppId,
          categories: tags([...(old?.categories || []), ...game.categories]),
        });
      }
    }
    return (mergedCache = [...merged.values()]);
  }
  async function action({ op, url }) {
    if (op === "list") return { sources: list() };
    if (op === "browse") {
      const data = await read(url);
      const rows = data?.sources ?? data?.data ?? data;
      if (!Array.isArray(rows) || rows.length > 500)
        invalid("Répertoire de sources attendu.");
      return {
        directory: rows
          .filter(
            (r) =>
              r &&
              typeof r.url === "string" &&
              /^https:\/\//.test(r.url) &&
              URL.canParse(r.url),
          )
          .map((r) => ({
            ...info(r, r.url),
            enabled: !!allowed(r.url),
            hosts: Array.isArray(r.topDownloadOption)
              ? tags(r.topDownloadOption.map((x) => x?.name))
              : [],
          })),
      };
    }
    if (pending.has(url)) invalid("Synchronisation en cours.");
    if (op === "remove") {
      if (busy()) invalid("Attends la fin des transferts.");
      db.prepare("DELETE FROM ark_sources WHERE url=?").run(url);
      cache.delete(url);
      mergedCache = null;
      return { sources: list() };
    }
    if (op !== "sync") invalid("Action inconnue.");
    url = urlOf(url);
    if (pending.has(url) || pending.size >= 3)
      invalid("Synchronisation en cours.");
    pending.add(url);
    try {
      const data = parse(await read(url), url);
      signal.throwIfAborted();
      if (busy()) invalid("Attends la fin des transferts.");
      const others = [...cache].filter(([key]) => key !== url);
      if (
        others.length >= 32 ||
        others.reduce((n, [, s]) => n + s.games.length, data.games.length) >
          5000
      )
        invalid("Limite de 32 sources ou 5 000 entrées atteinte.");
      const updated = Date.now();
      db.prepare(
        "INSERT INTO ark_sources VALUES(?,?,?,NULL) ON CONFLICT(url) DO UPDATE SET snapshot=excluded.snapshot,updated=excluded.updated,error=NULL",
      ).run(url, JSON.stringify(data), updated);
      cache.set(url, { ...data, updated });
      mergedCache = null;
      return { sources: list() };
    } catch (e) {
      const message =
        e.status === 400 ? e.message : "Source inaccessible ou délai dépassé.";
      if (!signal.aborted && cache.has(url)) {
        cache.get(url).error = message;
        db.prepare("UPDATE ark_sources SET error=? WHERE url=?").run(
          message,
          url,
        );
      }
      invalid(message);
    } finally {
      pending.delete(url);
    }
  }
  const timer = setInterval(async () => {
    for (const [url, s] of cache) {
      if (signal.aborted || busy()) return;
      if (allowed(url) && Date.now() - s.updated >= 6 * 3600000)
        await action({ op: "sync", url }).catch(() => {});
    }
  }, 1800000);
  timer.unref();
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  return { entries, action };
}
module.exports = { createSources };
