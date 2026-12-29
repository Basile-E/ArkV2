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
  // Only the administrator can subscribe to a listed public JSON document.
  // Never grant the domain permission to supply game packages.
  async function readPublicIndex(url) {
    const u = new URL(url);
    if (
      u.protocol !== "https:" ||
      u.port ||
      u.username ||
      u.password ||
      u.hash ||
      require("node:net").isIP(u.hostname) ||
      u.hostname.includes(":")
    )
      invalid("Adresse de source non prise en charge.");
    const { address } = await require("node:dns").promises.lookup(u.hostname, {
      family: 4,
    });
    const [a, b] = address.split(".").map(Number);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && [0, 168].includes(b)) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && [18, 19].includes(b))
    )
      invalid("Adresse non publique.");
    const body = await new Promise((resolve, reject) => {
      require("node:https")
        .get(
          u,
          {
            agent: false,
            family: 4,
            lookup: (_host, _options, cb) => cb(null, address, 4),
            signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
            headers: {
              Accept: "application/json",
              "Accept-Encoding": "identity",
            },
          },
          (res) => {
            if (res.statusCode === 200) resolve(res);
            else {
              res.destroy();
              reject(Error("HTTP " + res.statusCode));
            }
          },
        )
        .on("error", reject);
    });
    return decode(body);
  }
  async function read(url, library = false) {
    const res = await fetchImpl(library ? url : urlOf(url), {
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    });
    if (!res.ok) invalid("Source HTTP " + res.status);
    return decode(res.body);
  }
  async function decode(body) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of body) {
      if ((bytes += chunk.length) > 64 * 1024 * 1024)
        invalid("Index supérieur à 64 Mio.");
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
      typeof row.rating === "object"
        ? (row.rating?.average ?? row.rating?.avg ?? row.rating?.score)
        : row.rating;
    return {
      name: clean(row.title || row.name) || new URL(url).hostname,
      url,
      description: clean(row.description, 350),
      categories: tags(row.categories),
      platforms: tags(row.platforms),
      trusted: Array.isArray(row.status) && row.status.includes("Trusted"),
      rating:
        Number.isFinite(rating) && rating >= 0 && rating <= 5 ? rating : null,
      votes: Number.isSafeInteger(row.rating?.total) ? row.rating.total : null,
      count: Number.isSafeInteger(
        row.count ?? row.gamesCount ?? row.gameCount ?? row.downloadCount,
      )
        ? (row.count ?? row.gamesCount ?? row.gameCount ?? row.downloadCount)
        : null,
    };
  }
  function parse(data, url) {
    const rows = data?.downloads ?? data?.games ?? data;
    if (!Array.isArray(rows) || !rows.length || rows.length > 120000)
      invalid("Index attendu : 1 à 120 000 jeux.");
    const meta = info(data, url),
      games = [],
      hosts = new Set();
    let skipped = 0;
    for (const row of rows) {
      const title = clean(row?.game || row?.title || row?.name, 200);
      if (!title) { skipped++; continue; }
      const links = [
        row.source?.url,
        row.url,
        ...(Array.isArray(row.uris) ? row.uris : []),
        ...Object.values(row.download_links || {}).flat(),
      ].filter(x => typeof x === "string" && x.length <= 2048);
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
      const reason = !links.length ? "no_link" : !link ? "no_authorized_archive" : !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 1024 ** 4 ? "invalid_size" : !/^[a-f0-9]{64}$/.test(sha) ? "missing_hash" : "invalid_filename";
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
      const steamAppId = Number(row.steamAppId || row.steamId || row.steam_appid || row.steam_app_id || row.steamAppID || row.steamappid);
      const igdbId = Number(row.igdbId || row.igdb_id || row.igdb?.id);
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
        unavailableReason: source ? null : reason,
        igdbId: Number.isSafeInteger(igdbId) && igdbId > 0 ? igdbId : null,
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
    if (!games.length) invalid("Aucun titre valide dans cet index.");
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
        skipped,
        ready: games.filter((g) => g.source).length,
      },
      games,
    };
  }
  function list() {
    return Array.from(cache, ([url, s]) => ({
      ...s.meta,
      updated: s.updated,
      error: allowed(url) || s.library ? s.error : "Origine désactivée",
    }));
  }
  function references() {
    const out=[];
    for (const [url,s] of cache) {
      if (!allowed(url) && !s.library) continue;
      for (const g of s.games) out.push({...g, source:allowed(g.source?.url)?g.source:null,ref: hash(JSON.stringify([url,g.id,g.steamAppId||null,g.igdbId||null])), indexName:s.meta.name});
    }
    return out;
  }
  let mergedCache;
  function entries() {
    if (mergedCache) return mergedCache;
    const merged = new Map();
    for (const [url, s] of cache) {
      if (!allowed(url) && !s.library) continue;
      for (const game of s.games) {
        const source = allowed(game.source?.url) ? game.source : null;
        const ref = hash(JSON.stringify([url,game.id,game.steamAppId||null,game.igdbId||null]));
        let id = game.id;
        const conflicting = old => old && ((old.steamAppId && game.steamAppId && old.steamAppId !== game.steamAppId) || (old.igdbId && game.igdbId && old.igdbId !== game.igdbId));
        if (conflicting(merged.get(id))) id = game.id+"-"+hash(JSON.stringify([game.steamAppId,game.igdbId])).slice(0,12);
        const old = merged.get(id);
        if (!old) {
          merged.set(id, {
            ...game, id, sourceRefs:[ref],
            source,
            file: source ? game.file : "",
            indexName: s.meta.name,
          });
          continue;
        }
        const item = old?.source
          ? old
          : {
              ...game, id,
              source,
              file: source ? game.file : "",
              indexName: s.meta.name,
            };
        merged.set(id, {
          ...item,
          sourceRefs:[...new Set([...(old.sourceRefs||[]),ref])],
          igdbId: item.igdbId || old?.igdbId || game.igdbId,
          description: item.description || old?.description || game.description,
          steamAppId: item.steamAppId || old?.steamAppId || game.steamAppId,
          categories: tags([...(old?.categories || []), ...game.categories]),
        });
      }
    }
    return (mergedCache = [...merged.values()]);
  }
  let snapshot,
    loading,
    nextAttempt = 0;
  const endpoint = "https://api.hydralibrary.com/sources";
  const nonnegative = (value) =>
    Number.isSafeInteger(value) && value >= 0 ? value : null;
  async function loadLibrary() {
    const items = new Map();
    for (let page = 1; page <= 5; page++) {
      const data = await read(endpoint + "?page=" + page + "&limit=100", true);
      const rows = data?.sources ?? data?.data?.sources ?? data?.data ?? data;
      if (!Array.isArray(rows)) invalid("Réponse Hydra Library non reconnue.");
      const before = items.size;
      for (const row of rows) {
        if (
          !row ||
          typeof row.url !== "string" ||
          row.url.length > 2048 ||
          !URL.canParse(row.url)
        )
          continue;
        const u = new URL(row.url);
        if (u.protocol !== "https:" || u.username || u.password || u.hash)
          continue;
        const opts = row.topDownloadOption ?? row.topDownloadOptions ?? [];
        const s = info(row, u.href);
        items.set(u.href, {
          ...s,
          id: hash(u.href),
          domain: u.hostname,
          statuses: tags(row.status),
          installs: nonnegative(
            row.stats?.installs ??
              row.installCount ??
              row.installs ??
              row.installations,
          ),
          copies: nonnegative(row.stats?.copies ?? row.copyCount ?? row.copies),
          activity: nonnegative(row.stats?.recentActivity),
          created: clean(row.addedDate ?? row.createdAt, 35),
          hosts: Array.isArray(opts)
            ? tags(
                opts.map((x) =>
                  typeof x === "string"
                    ? x
                    : x?.name +
                      (Number.isInteger(x?.count) ? " · " + x.count : ""),
                ),
              )
            : [],
          enabled: !!allowed(u.href),
        });
      }
      if (
        before === items.size ||
        page >= (data.totalPages ?? data.pagination?.totalPages ?? Infinity) ||
        (rows.length < 100 &&
          !(
            data.totalPages > page ||
            data.pagination?.totalPages > page ||
            data.total > items.size
          ))
      )
        break;
    }
    if (!items.size) invalid("Répertoire Hydra Library vide.");
    snapshot = { directory: [...items.values()], updated: Date.now() };
  }
  async function library(publicView = false) {
    if (Date.now() >= nextAttempt && !loading) {
      loading = loadLibrary()
        .then(
          () => {
            nextAttempt = Date.now() + 1800000;
          },
          () => {
            nextAttempt = Date.now() + 30000;
          },
        )
        .finally(() => {
          loading = null;
        });
    }
    await loading;
    if (!snapshot)
      invalid(
        "Hydra Library indisponible. Réessaie dans 30 secondes ou utilise un index personnalisé.",
      );
    return {
      updated: snapshot.updated,
      stale: Date.now() - snapshot.updated >= 1800000,
      directory: snapshot.directory.map(({ url, enabled, ...card }) => ({
        ...card,
        added: cache.has(url),
        ...(publicView ? {} : { url, enabled }),
      })),
    };
  }
  async function action({ op, url }) {
    if (op === "hydra") return library();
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
    if (op !== "sync" && op !== "subscribe") invalid("Action inconnue.");
    const listed =
      op === "subscribe" && snapshot?.directory.some((s) => s.url === url);
    if (op === "subscribe" && !listed)
      invalid("Actualise le répertoire avant l’ajout.");
    const external = !!(listed || cache.get(url)?.library);
    if (!external) url = urlOf(url);
    if (pending.has(url) || pending.size >= 3)
      invalid("Synchronisation en cours.");
    pending.add(url);
    try {
      const data = parse(
        external && !allowed(url)
          ? await readPublicIndex(url)
          : await read(url),
        url,
      );
      data.library = external;
      signal.throwIfAborted();
      if (busy()) invalid("Attends la fin des transferts.");
      const others = [...cache].filter(([key]) => key !== url);
      if (
        others.length >= 32 ||
        others.reduce((n, [, s]) => n + s.games.length, data.games.length) >
          150000
      )
        invalid("Limite de 32 sources ou 150 000 entrées atteinte.");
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
      if ((allowed(url) || s.library) && Date.now() - s.updated >= 6 * 3600000)
        await action({ op: "sync", url }).catch(() => {});
    }
  }, 1800000);
  timer.unref();
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  function stats(){
    return Array.from(cache,([url,s])=>({id:hash(url),name:s.meta.name,count:s.games.length,
      ready:s.games.filter(g=>allowed(g.source?.url)).length,skipped:s.meta.skipped||0,error:s.error||null,updated:s.updated,active:!!(allowed(url)||s.library)}));
  }
  // Inspect each subscription before deduplication. Never expose download URLs.
  function search(title,key,steam,titleKey){
    const hits=[], related=[];
    const query=title.toLowerCase();
    for(const [url,s] of cache){
      const active=!!(allowed(url)||s.library);
      for(const row of s.games){
        const byId=steam && row.steamAppId;
        const match=byId ? steam===row.steamAppId : titleKey(row.title)===key;
        if(!match && !row.title.toLowerCase().includes(query))continue;
        const list=match?hits:related;
        if(list.length>=30)continue;
        list.push({name:s.meta.name,title:row.title,steamAppId:row.steamAppId,
          ref:hash(JSON.stringify([url,row.id,row.steamAppId||null,row.igdbId||null])), reason:allowed(row.source?.url)?null:row.unavailableReason||"no_authorized_archive", status:!active?"inactive":!match?"related":allowed(row.source?.url)?"ready":"unsupported"});
      }
    }
    return {results:hits.concat(related).slice(0,30)};
  }
  return { entries, references, action, stats, search, publicLibrary: () => library(true) };
}
module.exports = { createSources };
