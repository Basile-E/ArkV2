"use strict";
const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const crypto = require("node:crypto");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const { background, safeFile } = require("./discovery.cjs");
const fail = (status, message) => Object.assign(new Error(message), { status });
const gameId = /^[a-z0-9][a-z0-9_-]{0,95}$/;
const uuid = /^[a-f0-9-]{36}$/;
const packageName = /^[^/\\\x00-\x1f\x7f:<>|"*?]{1,180}\.(zip|7z|rar|tar\.gz|tgz|iso|dmg|exe|msi|pkg|appimage|arkdata)$/i;
const isPackage = name => typeof name === "string" && packageName.test(name) && !name.startsWith(".") && !/[. ]$/.test(name) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name);
const validAppId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const now = () => new Date().toISOString();
const MAX_GAMES = 5000;
const MAX_PENDING = 30;
const MAX_PACKAGE_BYTES = 1024 ** 4;
const MAX_MANIFEST_BYTES = 1024 * 1024;

function createCatalog({ db, gamesDir, additionalGamesDirs = [], importOrigins = [], adminToken = "", fetchImpl = globalThis.fetch }) {
  fs.mkdirSync(gamesDir, { recursive: true, mode: 0o750 });
  const root = fs.realpathSync(gamesDir);
  const roots = [root, ...additionalGamesDirs];

  let discovered = [], scanning, scannedAt = 0;
  const manifests = new Map(), lifetime = new AbortController();
  function rescan() {
    if (!scanning) scanning = background({roots,root}, lifetime.signal)
      .then(items => { discovered = items; scannedAt = Date.now(); })
      .finally(() => { scanning = null; });
    return scanning;
  }
  async function ensureScan() {
    if (!scannedAt) {
      // Large NAS scans may outlast the HTTP deadline. Serve the partial catalog meanwhile.
      let timer;
      try { await Promise.race([rescan(),new Promise(resolve=>{timer=setTimeout(resolve,1500);})]); }
      finally { clearTimeout(timer); }
    }
    else if (Date.now()-scannedAt > 60000) rescan().catch(console.error);
  }
  function entryFile(entry) {
    if (entry.folder) return null;
    return entry.discovered ? safeFile(entry.root, entry.relative) : localFile(entry.file);
  }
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
  let uploading = false;
  // Remove only our unpublished upload temporary files after an interrupted run.
  for (const name of fs.readdirSync(root)) {
    if (/^\.ark-upload-[a-f0-9-]{36}\.part$/.test(name)) {
      try { fs.unlinkSync(path.join(root, name)); } catch {}
    }
  }
  function localFile(name) {
    if (!isPackage(name)) return null;
    try {
      const file = path.join(root, name);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0) return null;
      return { file, stat };
    } catch (e) { if (e.code === "ENOENT") return null; throw e; }
  }
  const manifestPath = path.join(root, "catalog.json");
  function readManifest() {
    let data;
    try {
      const st = fs.lstatSync(manifestPath);
      if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_MANIFEST_BYTES) throw Error();
      data = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return { games: [] };
      throw fail(503, "Invalid catalog.json. Check the server catalog configuration.");
    }
    if (!data || !Array.isArray(data.games) || data.games.length > MAX_GAMES) throw fail(503, "Invalid catalog.json games list.");
    return data;
  }
  function validateManifest(data, status = 503) {
    if (!data || !Array.isArray(data.games) || data.games.length > MAX_GAMES) throw fail(status, "Invalid catalog.json games list.");
    const seenIds = new Set(), seenFiles = new Set();
    return data.games.map(row => {
      if (!row || typeof row.id !== "string" || !gameId.test(row.id) || !isPackage(row.file) ||
          typeof row.title !== "string" || !row.title.trim() || row.title.length > 200 ||
          seenIds.has(row.id) || seenFiles.has(row.file.toLowerCase()))
        throw fail(status, "Invalid or duplicate catalog entry.");
      seenIds.add(row.id); seenFiles.add(row.file.toLowerCase());
      let source = null;
      if (row.source) {
        try {
          const url = new URL(row.source.url);
          if (!allowOrigins.has(url.origin) || url.username || url.password || url.hash ||
              !Number.isSafeInteger(row.source.bytes) || row.source.bytes <= 0 ||
              row.source.bytes > MAX_PACKAGE_BYTES || !/^[a-f0-9]{64}$/i.test(row.source.sha256)) throw Error();
          source = { url: url.href, bytes: row.source.bytes, sha256: row.source.sha256.toLowerCase() };
        } catch { throw fail(status, "Invalid or non-allowlisted import source. Configure an HTTPS origin first."); }
      }
      return { id: row.id, title: row.title.trim(), file: row.file, source,
        steamAppId: validAppId(row.steamAppId) ? Number(row.steamAppId) : null,
        description: typeof row.description === "string" ? row.description.slice(0, 2000) : "",
        platform: typeof row.platform === "string" ? row.platform.slice(0, 50) : null };
    });
  }
  function parseManifest() { return validateManifest(readManifest()); }
  function writeManifest(data) {
    validateManifest(data, 400);
    const contents = JSON.stringify(data, null, 2) + "\n";
    if (Buffer.byteLength(contents) > MAX_MANIFEST_BYTES) throw fail(413, "Catalog metadata limit reached.");
    const temp = path.join(root, ".ark-catalog-" + crypto.randomUUID() + ".tmp");
    try {
      fs.writeFileSync(temp, contents, { flag: "wx", mode: 0o640 });
      fs.renameSync(temp, manifestPath);
    } finally { try { fs.unlinkSync(temp); } catch {} }
  }
  const sources = require("./sources.cjs").createSources({
    db, allowOrigins, fetchImpl, signal:lifetime.signal, isPackage,
    busy:()=>!!db.prepare("SELECT 1 FROM catalog_jobs WHERE game_id LIKE 'idx-%' AND (state IN ('queued','preparing') OR transfer_state='sending') LIMIT 1").get()
  });
  // Persist the identity of imported archives independently of subscriptions.
  db.exec("CREATE TABLE IF NOT EXISTS imported_packages(file TEXT PRIMARY KEY, metadata TEXT NOT NULL)");
  const {legacyCatalogKey:titleKey,normalizeTitle,parseTitle,localIdentity}=require("./game-linker.mjs");
  let indexer;
  const linker=require("./linker.cjs").createLinker({db,titleKey,outcomeFor:row=>indexer?.outcome(row)});
  const igdb=require("./igdb.cjs").createIgdb({db,fetchImpl,signal:lifetime.signal});
  let links=new Map(), refs=[], remoteCanonical=new Map(), localLinks=new Map();
  let snapshot, remoteIds, remoteFiles, remoteTitles, remoteSteam, linkedTitles, linkedSteam, summary;
  let indexSourceIdentity,indexDiscoveryIdentity,indexRefs=[];
  function getIndexRefs(){
    const identity=sources.entries();
    if(indexSourceIdentity!==identity||indexDiscoveryIdentity!==discovered){
      indexSourceIdentity=identity;indexDiscoveryIdentity=discovered;
      // Only metadata from the already completed safe discovery scan enters
      // the linker. No paths, executable contents or archive bytes leave it.
      const local=discovered.map(g=>({
        ref:digest("local-discovery:"+g.id).slice(0,32),
        localGameId:g.id,indexName:"Bibliothèque locale",source:null,
        steamAppId:g.steamAppId||null,igdbId:g.igdbId||null,...localIdentity(g.title)
      }));
      indexRefs=[...sources.references(),...local];
    }
    return indexRefs;
  }
  indexer=require("./igdb-indexer.cjs").createIgdbIndexer({db,igdb,linker,getRefs:getIndexRefs,onChange:()=>{snapshot=null;},signal:lifetime.signal});
  function refreshSources(){
    const indexed=sources.entries(),currentRefs=getIndexRefs();
    if(snapshot===currentRefs)return;
    snapshot=currentRefs;
    refs=currentRefs;
    links=linker.rebuild(refs);
    refs=currentRefs.map(row=>links.has(row.ref)?sources.linkedArchive(row,torrents.enabled):row);
    remoteCanonical=new Map();localLinks=new Map();
    remoteIds=new Map();remoteFiles=new Map();remoteTitles=new Map();remoteSteam=new Map();linkedTitles=new Map();linkedSteam=new Map();
    const keys=new Set();
    function add(map,key,g){
      if(!key)return;
      if(!map.has(key))map.set(key,[]);
      map.get(key).push(g);
    }
    for(const g of indexed){
      const key=titleKey(g.title);
      keys.add(key||g.id);
      remoteIds.set(g.id,g);
      if(g.file)remoteFiles.set(g.file.toLowerCase(),g);
      add(remoteTitles,key,g);add(remoteSteam,g.steamAppId,g);

    }
    for(const row of refs){
      const linked=links.get(row.ref);
      if(row.localGameId)localLinks.set(row.localGameId,linked?.id||null);
      if(!linked)continue;
      const parsed=parseTitle(row.title);
      add(linkedTitles,JSON.stringify([parsed.key,row.year??parsed.year,parsed.kind]),{...row,canonicalId:linked.id});
      add(linkedSteam,row.steamAppId,{...row,canonicalId:linked.id});
      if(row.localGameId)continue;
      const {ref,...data}=row;
      const g={...data,id:"idx-"+ref,igdbId:linked.id};
      remoteIds.set(g.id,g);add(remoteCanonical,linked.id,g);
      if(g.file&&g.source)remoteFiles.set(g.file.toLowerCase(),g);
    }
    summary={total:keys.size,entries:indexed.length,linker:{games:linker.count(),linked:links.size,references:new Set(refs.map(r=>r.ref)).size}};
  }
  const linkerDebug=require("./linker-debug.cjs").createLinkerDebug({
    linker,titleKey,getRefs:()=>{refreshSources();return refs;},getLinks:()=>{refreshSources();return links;},
    outcomeFor:row=>indexer.outcome(row),changed:()=>{indexer.wake();snapshot=null;refreshSources();}
  });
  function sourceStats(){
    refreshSources();
    return {...summary,sources:sources.stats()};
  }
  function linkedResults(data){
    refreshSources();
    const offset=Number(data.offset??0),query=String(data.query||"").trim().slice(0,200);
    if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)throw fail(400,"Page invalide.");
    const q=normalizeTitle(query),groups=new Map(),seen=new Set();
    for(const row of refs){
      if(seen.has(row.ref))continue;seen.add(row.ref);
      const link=links.get(row.ref),game=link&&linker.game(link.id);
      if(!game)continue;
      let group=groups.get(game.id);
      if(!group){
        group={game,references:0,local:0,authorized:0,blocked:0,methods:{},sources:new Set(),matches:!query||String(game.id)===query||[game.title,...game.aliases].some(n=>q&&normalizeTitle(n).includes(q))};
        groups.set(game.id,group);
      }
      group.references++;
      if(row.localGameId)group.local++;else if(row.source)group.authorized++;else group.blocked++;
      group.methods[link.method]=(group.methods[link.method]||0)+1;
      if(row.indexName)group.sources.add(row.indexName);
      if(q&&[row.title,row.indexName].some(n=>normalizeTitle(n).includes(q)))group.matches=true;
    }
    const all=[...groups.values()].filter(g=>g.matches).sort((a,b)=>a.game.title.localeCompare(b.game.title)||a.game.id-b.game.id);
    return {offset,total:all.length,totalReferences:all.reduce((n,g)=>n+g.references,0),items:all.slice(offset,offset+50).map(({matches,sources,...g})=>({...g,sources:[...sources].sort()}))};
  }
  function receipt(file){
    const row=db.prepare("SELECT metadata FROM imported_packages WHERE file=?").get(file);
    return row?JSON.parse(row.metadata):null;
  }
  function remember(g,hash=g.source?.sha256,info=null){
    const {id,file,title,description,platform,steamAppId,igdbId,version,categories}=g;
    db.prepare("INSERT OR REPLACE INTO imported_packages VALUES (?,?)").run(file,JSON.stringify({id,file,title,description,platform,steamAppId,igdbId,version,categories,verifiedHash:hash,...(info?{verifiedBytes:info.stat.size,verifiedMtime:info.stat.mtimeMs,approval:g.source?.approval||null}:{})}));
  }
  const torrents=require("./torrent.cjs").createTorrentManager({db,root,fetchImpl,isPackage,remember,signal:lifetime.signal,canPublish:file=>!parseManifest().some(g=>g.file.toLowerCase()===file.toLowerCase())});
  function matchesFile(entry,info){
    if(!info)return false;
    if(entry.verifiedBytes!=null&&(entry.verifiedBytes!==info.stat.size||entry.verifiedMtime!==info.stat.mtimeMs))return false;
    if(!entry.source)return true;
    if(entry.source.bytes!=null&&info.stat.size!==entry.source.bytes)return false;
    if(entry.source.approval||entry.source.bytes==null){
      const recorded=receipt(entry.file);
      return !!(recorded?.verifiedHash&&recorded.verifiedBytes===info.stat.size&&recorded.verifiedMtime===info.stat.mtimeMs&&
        (entry.source.approval?recorded.approval===entry.source.approval:recorded.verifiedHash===entry.source.sha256));
    }
    return true;
  }
  function archiveSignature(header,file){
    const starts=hex=>header.subarray(0,hex.length/2).toString("hex")===hex;
    if(/\.zip$/i.test(file))return ["504b0304","504b0506","504b0708"].some(starts);
    if(/\.7z$/i.test(file))return starts("377abcaf271c");
    if(/\.rar$/i.test(file))return starts("526172211a0700")||starts("526172211a070100");
    if(/\.(?:tar\.gz|tgz)$/i.test(file))return starts("1f8b08");
    return false;
  }
  function entries({query="",selected="",limit=MAX_GAMES,localOnly=false}={}) {
    const configured = parseManifest();
    const seen = new Set(configured.map(e => e.file.toLowerCase()));
    const ids = new Set(configured.map(e => e.id));
    refreshSources();
    const saved=new Map(db.prepare("SELECT * FROM imported_packages").all().map(row=>[row.file,JSON.parse(row.metadata)]));
    const directory = fs.opendirSync(root);
    try {
      for (let item; configured.length < MAX_GAMES && (item = directory.readSync()); ) {
        if (!item.isFile() || !isPackage(item.name) || seen.has(item.name.toLowerCase()) || !localFile(item.name)) continue;
        const imported=saved.get(item.name)||remoteFiles.get(item.name.toLowerCase());
        if(imported&&!ids.has(imported.id)&&(!imported.source?.approval&&imported.source?.bytes!==null||saved.has(item.name))){
          if(!saved.has(item.name))remember(imported);
          ids.add(imported.id);seen.add(item.name.toLowerCase());
          configured.push({...imported,file:item.name,source:null,indexName:undefined,imported:true});
          continue;
        }
        const id = "local-" + digest(item.name).slice(0, 32);
        if (ids.has(id)) continue;
        seen.add(item.name.toLowerCase());
        configured.push({ id, title: item.name.replace(/\.(tar\.gz|[^.]+)$/i, ""), file: item.name,
          source: null, steamAppId: null, description: "", platform: null });
      }
    } finally { directory.closeSync(); }
    const local=[...configured,...discovered.filter(e=>!ids.has(e.id))];
    const all=localOnly?local.filter(g=>present(g).state==="available"):local;
    const filtered=query?all.filter(g=>[g.title,g.file,g.platform,g.indexName,...(g.categories||[])].join(" ").toLowerCase().includes(query)||titleKey(g.title).includes(titleKey(query))&&!!titleKey(query)):all;
    const page=filtered.slice(0,limit);
    const target=selected&&all.find(g=>g.id===selected);
    if(target&&!page.includes(target))page.unshift(target);
    page.total=filtered.length;
    return page.sort((a,b)=>a.title.localeCompare(b.title));
  }
  function canonicalId(entry) {
    // Explicit, reviewed links to discovered items take precedence; preserve
    // exclusions and unresolved results rather than silently re-linking.
    if(localLinks.has(entry.id))return localLinks.get(entry.id);
    return linker.match(entry)?.id||entry.igdbId||null;
  }
  function present(entry) {
    const file = entryFile(entry),igdbId=canonicalId(entry);
    return { categories:entry.categories,version:entry.version,indexName:entry.indexName,id: entry.id, title: entry.title, fileName: entry.file, description: entry.description,
      platform: entry.platform, steamAppId: entry.steamAppId, ...(igdbId?{igdbId}:{}), bytes: file?.stat.size ?? entry.source?.bytes ?? null,
      state: entry.folder ? "available" : file ? (matchesFile(entry,file) ? "available" : "missing") : (entry.source || entry.folder) ? "onDemand" : "missing", ...(entry.imported?{imported:true}:{}), ...(entry.discovered ? { discovered: true } : {}) };
  }
  function list() { return entries({localOnly:true}).map(present); }
  function find(id) {
    if (!gameId.test(id || "")) throw fail(400, "Invalid game ID.");
    const item = entries({selected:id}).find(entry => entry.id === id)||remoteIds.get(id);
    if (!item) throw fail(404, "Game not found in the server catalog.");
    return item;
  }
  function revision(entry) { return digest(JSON.stringify(entry)); }
  function adminView(entry) {
    return { ...present(entry), source: entry.source, revision: revision(entry) };
  }
  function metadata(data, id) {
    if (typeof data.title !== "string" || !data.title.trim() || data.title.length > 200 ||
        !isPackage(data.fileName) || (data.description != null && (typeof data.description !== "string" || data.description.length > 2000)) ||
        (data.platform != null && (typeof data.platform !== "string" || data.platform.length > 50)) ||
        (data.steamAppId != null && data.steamAppId !== "" && !validAppId(data.steamAppId))) {
      throw fail(400, "Invalid game metadata or package filename.");
    }
    const row = { id, title: data.title.trim(), file: data.fileName,
      description: data.description || "", platform: data.platform || null,
      steamAppId: data.steamAppId ? Number(data.steamAppId) : null,
      source: data.source || null };
    // Same validation applies to operator-supplied manifest and dashboard.
    return validateManifest({ games: [row] }, 400)[0];
  }
  function saveGame(data, id) {
    // All reads and the exclusive metadata write occur synchronously.
    const document = readManifest();
    const configured = validateManifest(document);
    const currentEntries = entries();
    const current = id ? currentEntries.find(entry => entry.id === id) : null;
    if (id && !current) throw fail(404, "Game not found.");
    if (current?.discovered || current?.indexName || current?.imported) throw fail(409, "Automatically detected entries are read-only.");
    if (current && data.revision !== revision(current)) throw fail(409, "Game changed. Reopen the editor before saving.");
    const owned = configured.find(entry => entry.file.toLowerCase() === String(data.fileName).toLowerCase() && entry.id !== id);
    if (owned) throw fail(409, "This package is already associated with another configured game.");
    // Adopt an automatically discovered package rather than duplicating it or
    // changing the ID of requests made before it had metadata.
    const auto = !id && currentEntries.find(entry => !entry.discovered && entry.file === data.fileName && !configured.some(row => row.id === entry.id));
    const game = metadata(data, id || auto?.id || "game-" + crypto.randomUUID());
    const presentFile = localFile(game.file);
    if (!presentFile && !game.source && (!current || game.file !== current.file))
      throw fail(400, "Upload or choose an existing package, or configure an authorized source.");
    if (presentFile && game.source && presentFile.stat.size !== game.source.bytes)
      throw fail(409, "Existing package size does not match the source.");
    if (current && (game.file !== current.file || JSON.stringify(game.source) !== JSON.stringify(current.source))) {
      const active = db.prepare("SELECT id,state,transfer_state FROM catalog_jobs WHERE game_id=?").all(current.id);
      if (running?.game_id === current.id || active.some(row => ["queued","preparing"].includes(row.state) || row.transfer_state === "sending" || activeTransfers.has(row.id)))
        throw fail(409, "A preparation or transfer is active. Wait for it to finish before changing the package or source.");
    }
    if (!current && !auto && currentEntries.length >= MAX_GAMES) throw fail(413, "Catalog is full.");
    const index = document.games.findIndex(row => row.id === game.id);
    // Keep unknown operator metadata intact when editing an existing record.
    if (index >= 0) document.games[index] = { ...document.games[index], ...game };
    else document.games.push(game);
    writeManifest(document);
    return adminView(game);
  }
  async function uploadPackage(req, name) {
    if (!isPackage(name)) throw fail(400, "Invalid package filename.");
    if (!/^application\/octet-stream(?:;|$)/i.test(req.headers["content-type"] || "")) throw fail(415, "Expected a binary package upload.");
    const raw = req.headers["content-length"];
    const expected = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(expected) || expected <= 0 || expected > MAX_PACKAGE_BYTES)
      throw fail(413, "A nonempty package smaller than 1 TiB with a known length is required.");
    if (uploading) throw fail(429, "Another package is being uploaded. Try again when it finishes.");
    if (fs.readdirSync(root).some(file => file.toLowerCase() === name.toLowerCase()))
      throw fail(409, "A file with this name already exists. Choose a new filename; existing packages are never overwritten.");
    const reserved = parseManifest().find(entry => entry.file.toLowerCase() === name.toLowerCase());
    if (reserved && reserved.file !== name) throw fail(409, "A catalog entry is reserved for a different filename.");
    if (reserved?.source && reserved.source.bytes !== expected) throw fail(409, "Package length does not match the configured source.");
    try {
      const disk = fs.statfsSync(root, { bigint: true });
      if (disk.bavail * disk.bsize < BigInt(expected)) throw fail(507, "Insufficient free space on the server.");
    } catch (error) {
      // Some removable or network filesystems cannot report free space.
      if (!["ENOSYS","ENOTSUP","EINVAL"].includes(error.code)) throw error;
    }
    uploading = true;
    const temp = path.join(root, ".ark-upload-" + crypto.randomUUID() + ".part");
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 24 * 60 * 60 * 1000);
    req.setTimeout(60_000, () => controller.abort());
    let bytes = 0;
    const hash = crypto.createHash("sha256");
    try {
      const counter = new Transform({ transform(chunk, _, cb) {
        bytes += chunk.length;
        if (bytes > expected) return cb(Error("Upload exceeded declared length."));
        hash.update(chunk); cb(null, chunk);
      } });
      await pipeline(req, counter, fs.createWriteStream(temp, { flags: "wx", mode: 0o640 }), { signal: controller.signal });
      const sha256 = hash.digest("hex");
      if (bytes !== expected || !req.complete || controller.signal.aborted) throw fail(400, "Upload incomplete.");
      if (reserved?.source && reserved.source.sha256 !== sha256) throw fail(409, "Package checksum does not match the configured source.");
      // Re-read the manifest, since metadata can change while a large upload streams.
      const latest = parseManifest().find(entry => entry.file.toLowerCase() === name.toLowerCase());
      if (latest && (latest.file !== name || (latest.source && (latest.source.bytes !== bytes || latest.source.sha256 !== sha256))))
        throw fail(409, "The catalog entry changed during upload.");
      // Synchronous exclusive publish closes the race with a metadata edit.
      try { fs.linkSync(temp, path.join(root, name)); }
      catch (error) { if (error.code === "EEXIST") throw fail(409, "A package with this filename appeared during upload."); throw error; }
      return { fileName: name, bytes, sha256 };
    } catch (error) {
      if (error.status) throw error;
      if (error.code === "ENOSPC") throw fail(507, "Insufficient free space on the server.");
      throw fail(400, "Upload interrupted or could not be saved.");
    } finally {
      clearTimeout(deadline);
      req.setTimeout(15_000);
      await fsp.unlink(temp).catch(() => {});
      uploading = false;
    }
  }
  function jobView(row) {
    return { direct: row.file_size === -1, id: row.id, gameId: row.game_id, title: row.title, state: row.state, bytes: row.bytes,
      total: row.total, error: row.error, created: row.created, updated: row.updated,
      fileName: row.file_name, transferState: row.transfer_state, transferredBytes: row.transferred_bytes };
  }
  function job(id, userId) {
    if (!uuid.test(id)) throw fail(404, "Request not found.");
    const row = db.prepare("SELECT * FROM catalog_jobs WHERE id=? AND user_id=?").get(id, userId);
    if (!row) throw fail(404, "Request not found.");
    return row;
  }
  function directReady(id,entry) {
    db.prepare("UPDATE catalog_jobs SET state='ready',file_name=?,file_size=-1,updated=? WHERE id=?").run(entry.file,now(),id);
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
    const file = entry.folder ? null : entryFile(entry);
    if (file && !matchesFile(entry,file)) throw fail(409, "Existing package does not match the verified import record. Contact the administrator.");
    if (!file && !entry.source && !entry.folder) throw fail(409, "File is not available on the server.");
    if (!entry.folder && !file && db.prepare("SELECT COUNT(*) AS n FROM catalog_jobs WHERE state IN ('queued','preparing')").get().n >= MAX_PENDING)
      throw fail(429, "Server download queue is full.");
    const requestId = crypto.randomUUID();
    // Bound the request history, never delete an active request.
    db.prepare(`DELETE FROM catalog_jobs WHERE user_id=? AND id IN (
      SELECT id FROM catalog_jobs WHERE user_id=? AND state NOT IN ('queued','preparing') AND COALESCE(transfer_state,'') != 'sending' ORDER BY created DESC LIMIT -1 OFFSET 199
    )`).run(user.id, user.id);
    db.prepare("INSERT INTO catalog_jobs (id,user_id,game_id,title,state,bytes,total,created,updated) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(requestId, user.id, id, entry.title, "queued", 0, file?.stat.size ?? entry.source?.bytes ?? null, now(), now());
    if (entry.folder) directReady(requestId,entry);
    else if (file) markReady(requestId, entry, file);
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
    let temp = path.join(root, ".ark-import-" + row.id + ".part");
    try {
      const entry = find(row.game_id);
      const file = entry.folder ? null : entryFile(entry);
      if (file) {
        if (!matchesFile(entry,file)) throw Error("Existing package size or integrity mismatch.");
        markReady(row.id, entry, file); return;
      }
      if (entry.folder) { directReady(row.id,entry); return; }
      if (!entry.source) throw Error("Import source unavailable.");
      // URL/length/hash are controlled by the local operator, never by clients.
      const source = entry.source;
      if(source.btih){
        const update=db.prepare("UPDATE catalog_jobs SET bytes=?,total=?,updated=? WHERE id=? AND state='preparing'");
        const actualHash=await torrents.prepareMagnet({id:row.id,entry,temp,abort:controller.signal,
          progress:(bytes,total)=>{if(!stopped)update.run(bytes,total,now(),row.id);}});
        controller.signal.throwIfAborted();
        const current=find(row.game_id);
        if(current.source?.btih!==source.btih||current.file!==entry.file||current.igdbId!==entry.igdbId)throw Error("Source unavailable");
        const target=path.join(root,entry.file);
        fs.linkSync(temp,target);
        try{
          const info=localFile(entry.file);
          remember(entry,actualHash,info);
          markReady(row.id,entry,info);
        }catch(e){fs.unlinkSync(target);throw e;}
        return;
      }
      const response = await fetchImpl(source.url, { redirect: "error", signal: controller.signal, headers: { "Accept-Encoding": "identity" } });
      if (!response.ok || response.status !== 200 || !response.body) {await response.body?.cancel();throw Object.assign(Error("Source did not return a file."),{reasonCode:"upstream_http",httpStatus:response.status});}
      const declared=response.headers.get("content-length"),encoding=response.headers.get("content-encoding"),type=response.headers.get("content-type")||"";
      const headerBytes=declared!==null&&/^\d+$/.test(declared)?Number(declared):null;
      const expected=source.bytes??headerBytes;
      if(encoding&&encoding.toLowerCase()!=="identity"||!source.sha256&&/^(?:text\/html|application\/json|text\/plain)(?:;|$)/i.test(type)){
        await response.body.cancel();throw Object.assign(Error("Source did not return an archive."),{reasonCode:"invalid_archive"});
      }
      if(!Number.isSafeInteger(expected)||expected<=0||expected>MAX_PACKAGE_BYTES||(declared!==null&&headerBytes!==expected)){
        await response.body.cancel();throw Object.assign(Error("Unexpected source size or missing Content-Length."),{reasonCode:"invalid_size"});
      }
      if(!source.sha256&&!source.approval){await response.body.cancel();throw Error("Import source unavailable.");}
      db.prepare("UPDATE catalog_jobs SET total=? WHERE id=? AND state='preparing'").run(expected,row.id);
      const hash=crypto.createHash("sha256");
      let bytes=0,last=0,header=Buffer.alloc(0);
      const counter=new Transform({transform(chunk,_,cb){
        bytes+=chunk.length;
        if(bytes>expected)return cb(Error("Import size exceeded."));
        if(header.length<8)header=Buffer.concat([header,chunk.subarray(0,8-header.length)]);
        hash.update(chunk);
        if(Date.now()-last>=1000){last=Date.now();if(!stopped)db.prepare("UPDATE catalog_jobs SET bytes=?,updated=? WHERE id=? AND state='preparing'").run(bytes,now(),row.id);}
        cb(null,chunk);
      }});
      await pipeline(Readable.fromWeb(response.body),counter,fs.createWriteStream(temp,{flags:"wx",mode:0o640}),{signal:controller.signal});
      const actualHash=hash.digest("hex");
      if(bytes!==expected||source.sha256&&actualHash!==source.sha256)throw Error("Import integrity check failed.");
      if(!source.sha256&&!archiveSignature(header,entry.file))throw Object.assign(Error("Source did not return an archive."),{reasonCode:"invalid_archive"});
      if (stopped || controller.signal.aborted) throw Error("Import cancelled.");
      // Exclusive publish; never replace the operator's existing package.
      await fsp.link(temp, path.join(root, entry.file));
      const info = localFile(entry.file);
      if(entry.indexName)remember(entry,actualHash,info);
      markReady(row.id, entry, info);
    } catch (error) {
      controller.abort();
      const reason = error.status&&[400,409,502,503].includes(error.status)?error.message:error.reasonCode==="upstream_http" ? "Hébergeur : réponse HTTP "+error.httpStatus+" au lieu d’une archive." :
        error.reasonCode==="invalid_archive" ? "Hébergeur : le contenu reçu n’est pas une archive compatible." :
        error.reasonCode==="invalid_size" ? "Hébergeur : taille incohérente ou en-tête Content-Length absent." :
        error.code === "ENOSPC" ? "Insufficient server storage." :
        error.code === "EACCES" || error.code === "EPERM" ? "Server storage permission denied." :
        /integrity|size|exceeded/i.test(error.message) ? "Source size or SHA-256 verification failed." :
        /return a file|unavailable/i.test(error.message) ? "Source unavailable or did not return an archive." :
        "Preparation failed. Check source connectivity and server storage.";
      if (!stopped) db.prepare("UPDATE catalog_jobs SET state='failed',error=?,updated=? WHERE id=? AND state='preparing'")
        .run(reason, now(), row.id);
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
    if (entry.folder) throw fail(409,"Update the ArkV2 client to 0.1.5 for direct transfers.");
    const current = entry.file === row.file_name && entryFile(entry);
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
      if (!matchesFile(entry,{stat})) throw fail(409, "Package no longer matches the verified import record.");
      const hash = (entry.source?.btih?receipt(entry.file)?.verifiedHash:entry.source?.sha256) || entry.verifiedHash || (entry.source?.approval?receipt(entry.file)?.verifiedHash:null) || null;
      const etag='"'+digest(JSON.stringify([row.game_id,entry.file,stat.size,stat.mtimeMs,hash]))+'"';
      if(req.headers["if-match"] && req.headers["if-match"]!==etag)throw fail(409,"Package changed. Create a new download request.");
      let start=0,partial=false;
      if(req.headers.range){
        const range=/^bytes=(\d+)-$/.exec(req.headers.range);
        if(!range||!Number.isSafeInteger(Number(range[1]))||Number(range[1])>=stat.size)throw fail(416,"Invalid offset.");
        start=Number(range[1]);partial=true;
      }
      sent=start;
      res.writeHead(partial?206:200, {
        "Content-Type": "application/octet-stream", "Content-Length": stat.size-start,
        "ETag":etag,"Accept-Ranges":"bytes",...(partial?{"Content-Range":"bytes "+start+"-"+(stat.size-1)+"/"+stat.size}:{}),
        "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(entry.file).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16)),
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        ...(hash ? { "X-ArkV2-SHA256": hash } : {})
      });
      if (req.method === "HEAD") { res.end(); return; }
      transferStarted = true;
      db.prepare("UPDATE catalog_jobs SET transfer_state='sending',transferred_bytes=?,updated=? WHERE id=?").run(start,now(), row.id);
      let last = 0;
      const progress = new Transform({ transform(chunk, _, cb) {
        sent += chunk.length;
        if (Date.now() - last >= 1000) {
          last = Date.now();
          db.prepare("UPDATE catalog_jobs SET transferred_bytes=?,updated=? WHERE id=?").run(sent, now(), row.id);
        }
        cb(null, chunk);
      } });
      await pipeline(handle.createReadStream({ start, autoClose: false }), progress, res);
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
  async function handle({ req, res, route, requireUser, requireCatalogUser, body, json }) {
    const method = req.method;
    if(route==="/ark/v1/services/qbittorrent"&&method==="GET"){
      json(res,200,{status:await torrents.health()});return true;
    }
    if(route==="/ark/v1/sources/stats"&&method==="GET"){
      json(res,200,sourceStats());return true;
    }
    if(route==="/ark/v1/search/sources"&&method==="POST"){
      const input=await body(req,128*1024);
      if(!Array.isArray(input.games)||input.games.length>250||!Array.isArray(input.sources)||input.sources.length>100||
        input.sources.some(id=>typeof id!=="string"||! /^[a-f0-9]{32}$/.test(id)))throw fail(400,"Filtre invalide.");
      refreshSources();
      const available=sources.stats().map(({id,name,active})=>({id,name,active}));
      const active=new Set(available.filter(s=>s.active&&input.sources.includes(s.id)).map(s=>s.id));
      const selected=new Set();
      for(const row of refs)if(active.has(row.sourceId)&&links.has(row.ref))selected.add(links.get(row.ref).id);
      const matches=[];
      for(let i=0;i<input.games.length;i++){
        const g=input.games[i];
        if(!g||typeof g.title!=="string"||g.title.length>200)continue;
        const row={title:g.title,steamAppId:validAppId(g.steamAppId)?Number(g.steamAppId):null,igdbId:validAppId(g.igdbId)?Number(g.igdbId):null};
        const canonical=linker.match(row);
        if(canonical&&selected.has(canonical.id))matches.push({index:i,igdbId:canonical.id});
      }
      json(res,200,{sources:available,matches});return true;
    }
    if(route==="/ark/v1/games/resolve"&&method==="POST"){
      const input=await body(req,2048);
      const title=String(input?.title||"").slice(0,200);
      const key=titleKey(title);
      const steam=validAppId(input?.steamAppId)?Number(input.steamAppId):null;
      if(!key&&!steam&&!validAppId(input?.igdbId))throw fail(400,"Titre ou identifiant requis.");
      await ensureScan();
      const local=entries({limit:Infinity});
      const match=g=>{
        if(input?.igdbId&&g.igdbId&&Number(input.igdbId)!==Number(g.igdbId))return false;
        if(steam&&g.steamAppId)return steam===Number(g.steamAppId);
        if(!key||titleKey(g.title)!==key)return false;
        const requested=parseTitle(title),candidate=parseTitle(g.title);
        return requested.year===(g.year??candidate.year);
      };
      let candidates=[...new Set([...local.filter(match),...(remoteSteam.get(steam)||[]).filter(match),...(remoteTitles.get(key)||[]).filter(match)])];
      const requestedId=validAppId(input?.igdbId)?Number(input.igdbId):null;
      const parsed=parseTitle(title);
      let canonical=linker.match({title,steamAppId:steam,igdbId:requestedId});
      // The client may display the original linked source title instead of the
      // IGDB name. Resolve only exact active links; never use similarity here.
      const linkedMatches=[...(linkedTitles.get(JSON.stringify([parsed.key,parsed.year,parsed.kind]))||[]),...(linkedSteam.get(steam)||[])]
        .filter(row=>(!steam||!row.steamAppId||Number(row.steamAppId)===steam)&&(!requestedId||row.canonicalId===requestedId));
      const linkedIds=new Set(linkedMatches.map(row=>row.canonicalId));
      if(!canonical&&requestedId&&linker.game(requestedId)){
        json(res,200,{game:null,reason:"identity_conflict",linked:true,igdbId:requestedId,details:["identity_conflict"]});return true;
      }
      if(linkedIds.size>1||(!requestedId&&canonical&&linkedIds.size&& !linkedIds.has(canonical.id))){
        json(res,200,{game:null,reason:"ambiguous",linked:true,details:["ambiguous"]});return true;
      }
      if(!canonical&&linkedIds.size===1){
        const id=[...linkedIds][0],game=linker.game(id);
        const evidence=linker.compare({title,steamAppId:steam,igdbId:requestedId},game);
        if(evidence.conflicts.length){
          json(res,200,{game:null,reason:"identity_conflict",linked:true,igdbId:id,details:["identity_conflict"]});return true;
        }
        canonical={id,method:"linked-reference"};
      }
      if(canonical){
        const localMatches=local.filter(g=>canonicalId(g)===canonical.id);
        candidates=[...new Set([...localMatches,...(remoteCanonical.get(canonical.id)||[])])];
      }
      const beforeFilter=candidates.length;
      if(steam&&canonical)candidates=candidates.filter(g=>!g.steamAppId||Number(g.steamAppId)===steam);
      else if(steam&&candidates.some(g=>Number(g.steamAppId)===steam))candidates=candidates.filter(g=>Number(g.steamAppId)===steam);
      if(!steam&&!canonical&&new Set(candidates.map(g=>g.steamAppId).filter(Boolean)).size>1){
        json(res,200,{game:null,reason:"ambiguous",details:["ambiguous"]});return true;
      }
      const exact=normalizeTitle(title);
      const rank=g=>(g.source?.sha256?4:0)+(steam&&steam===g.steamAppId?2:0)+(normalizeTitle(g.title)===exact?1:0);
      candidates.sort((a,b)=>rank(b)-rank(a));
      const evaluated=candidates.map(g=>({g,view:present(g)}));
      const providers=new Map();
      for(const {g,view} of evaluated){
        if(!g.sourceId||!g.indexName)continue;
        if(!providers.has(g.sourceId))providers.set(g.sourceId,{id:g.sourceId,name:g.indexName,files:[]});
        providers.get(g.sourceId).files.push({id:g.id,title:g.title,state:view.state,bytes:view.bytes,
          reason:view.state==="missing"?(g.unavailableReason||"not_available"):null});
      }
      const providersList=[...providers.values()].sort((a,b)=>a.name.localeCompare(b.name));
      const choice=evaluated.find(x=>x.view.state==="available")||evaluated.find(x=>x.g.source&&x.view.state==="onDemand");
      if(choice){
        json(res,200,{providers:providersList,game:{...choice.view,...(canonical?{igdbId:canonical.id}:{})},reason:null,linked:!!canonical});return true;
      }
      const counts=new Map();
      for(const {g,view} of evaluated){
        const reason=(g.source||g.verifiedBytes!=null)&&view.state==="missing"?"local_integrity_mismatch":g.unavailableReason||"not_available";
        counts.set(reason,(counts.get(reason)||0)+1);
      }
      if(!candidates.length&&canonical)counts.set(beforeFilter?"identity_conflict":"linked_no_active_reference",1);
      json(res,200,{providers:providersList,game:null,reason:counts.size?"unsupported":"not_found",linked:!!canonical,...(canonical?{igdbId:canonical.id}:{}),details:[...counts.keys()],diagnostics:[...counts].map(([code,count])=>({code,count}))});
      return true;
    }
    if(route==="/ark/v1/catalog/search" && method==="POST"){
      const input=await body(req,2048);
      const query=String(input?.query||"").trim().toLowerCase().slice(0,200);
      await ensureScan();
      const page=entries({query,selected:String(input?.selected||""),limit:200,localOnly:true});
      json(res,200,{games:page.map(present),total:page.total});return true;
    }
    if(route==="/ark/v1/directory" && method==="GET") { json(res,200,await sources.publicLibrary()); return true; }
    if (route === "/ark/v1/catalog" && method === "GET") {
      await ensureScan();
      const page=entries({localOnly:true}); json(res, 200, { games: page.map(present), total:page.total }); return true;
    }
    if (route === "/ark/v1/jobs") {
      // Browsing without a device identity never exposes another device's history.
      if (method === "GET" && !req.headers.authorization) {
        json(res, 200, { jobs: [] }); return true;
      }
      const user = requireCatalogUser(req, method === "POST");
      if (method === "GET") { json(res, 200, { jobs: db.prepare("SELECT * FROM catalog_jobs WHERE user_id=? ORDER BY created DESC LIMIT 200").all(user.id).map(jobView) }); return true; }
      if (method === "POST") { const { gameId } = await body(req, 4096); json(res, 201, { job: request(user, gameId) }); return true; }
    }
    const direct = /^\/ark\/v1\/jobs\/([a-f0-9-]{36})\/(manifest|parts\/(\d{1,6})\/(\d{1,15}))$/.exec(route);
    if (direct && method==="GET") {
      const row=job(direct[1],requireCatalogUser(req).id);
      if (row.state!=="ready" || row.file_size!==-1) throw fail(409,"Direct transfer unavailable.");
      if (activeTransfers.size>=4 || activeTransfers.has(row.id)) throw fail(429,"Busy");
      activeTransfers.add(row.id);
      try {
        if (direct[2]==="manifest") {
          const entry=find(row.game_id);
          if (!entry.folder) throw fail(404,"Folder unavailable.");
          req.setTimeout(120000);
          const files=await background({root:entry.root,folder:entry.folder},lifetime.signal);
          let total=0;
          for (const f of files) { f.offset=total; total+=f.size; }
          if (total>MAX_PACKAGE_BYTES) throw fail(413,"Game too large.");
          while (manifests.size>=8) manifests.delete(manifests.keys().next().value);
          const revision=digest(JSON.stringify(files));
          manifests.set(row.id,{entry,files,revision,total});
          db.prepare("UPDATE catalog_jobs SET total=?,transfer_state='sending',transferred_bytes=0 WHERE id=?").run(total,row.id);
          json(res,200,{files,revision,total}); return true;
        }
        const snapshot=manifests.get(row.id);
        if (!snapshot || req.headers["if-match"]!=='"'+snapshot.revision+'"') throw fail(409,"Refresh manifest");
        const {entry,files,total}=snapshot;
        const start=Number(direct[4]), f=files[Number(direct[3])];
        if (!f || start>=f.size) throw fail(416,"Invalid offset");
        const source=safeFile(entry.root,path.join(entry.folder,f.rel));
        if (!source) throw fail(409,"Source unavailable");
        const handle=await fsp.open(source.file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
        try {
          const check=async()=>{
            const st=await handle.stat();
            if (!st.isFile() || st.size!==f.size || st.mtimeMs!==f.mtime) throw fail(409,"Source changed");
          };
          await check();
          const buf=Buffer.alloc(Math.min(4*1024*1024,f.size-start));
          for(let pos=0;pos<buf.length;){
            const {bytesRead}=await handle.read(buf,pos,buf.length-pos,start+pos);
            if(!bytesRead) throw fail(409,"Short read");
            pos+=bytesRead;
          }
          await check();
          const sent=f.offset+start+buf.length;
          if (!snapshot.last || Date.now()-snapshot.last>750 || sent===total) {
            snapshot.last=Date.now();
            db.prepare("UPDATE catalog_jobs SET transferred_bytes=?,transfer_state=?,updated=? WHERE id=?").run(sent,sent===total?"sent":"sending",now(),row.id);
          }
          res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":buf.length,"X-ArkV2-SHA256":digest(buf),"Cache-Control":"private, no-store"});
          res.end(buf); return true;
        } finally { await handle.close(); }
      } finally { activeTransfers.delete(row.id); }
    }
    const report=/^\/ark\/v1\/jobs\/([a-f0-9-]{36})\/transfer-status$/.exec(route);
    if(report&&method==="POST"){
      const row=job(report[1],requireCatalogUser(req).id);
      const data=await body(req,1024);
      if(!["paused","interrupted","sent"].includes(data.state)||row.state!=="ready")throw fail(400,"Invalid transfer status.");
      if(activeTransfers.has(row.id))throw fail(409,"Transfer still active.");
      const bytes=Number(data.bytes);
      if(!Number.isSafeInteger(bytes)||bytes<0||row.total!=null&&bytes>row.total)throw fail(400,"Invalid byte count.");
      if(data.state==="sent"&&bytes!==row.total)throw fail(400,"Incomplete transfer.");
      db.prepare("UPDATE catalog_jobs SET transfer_state=?,transferred_bytes=?,updated=? WHERE id=?").run(data.state,bytes,now(),row.id);
      json(res,200,{job:jobView(job(row.id,row.user_id))});return true;
    }
    const match = /^\/ark\/v1\/jobs\/([a-f0-9-]{36})(\/file)?$/.exec(route);
    if (match) {
      const row = job(match[1], requireCatalogUser(req).id);
      if (match[2] && ["GET","HEAD"].includes(method)) { await sendFile(req, res, row); return true; }
      if (!match[2] && method === "GET") { json(res, 200, { job: jobView(row) }); return true; }
      if (!match[2] && method === "DELETE") { json(res, 200, { job: cancel(row) }); return true; }
    }
    if (route === "/ark/v1/admin/torrents" && method === "POST") {
      requireAdmin(req); json(res,200,await torrents.act(await body(req,1024*1024))); return true;
    }
    if (route === "/ark/v1/admin/sources" && method === "POST") {
      requireAdmin(req);
      const data=await body(req,1024*1024);
      if(data?.op==="igdbStatus"){json(res,200,igdb.status());return true;}
      if(data?.op==="igdbSave"){json(res,200,await igdb.save(data.clientId,data.clientSecret));return true;}
      if(data?.op==="igdbClear"){indexer.pause();json(res,200,await igdb.disconnect());return true;}
      if(data?.op==="igdbSearch"){
        const offset=Number(data.offset??0);if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw fail(400,"Page invalide.");
        const result=data.local?linker.searchGames(String(data.title||"").trim().slice(0,200),offset):await igdb.searchPage(data.title,offset);
        json(res,200,{...result,games:result.games.map(linker.normalizeGame)});return true;
      }
      if(data?.op==="sourceApproval"){const result=sources.approve(data.ref,data.fingerprint,data.enabled);snapshot=null;refreshSources();json(res,200,result);return true;}
      if(data?.op==="linkerDebug"){json(res,200,linkerDebug.execute(data));return true;}
      if(data?.op==="igdbIndexStart"||data?.op==="igdbAuto"){json(res,200,indexer.start());return true;}
      if(data?.op==="igdbIndexPause"){json(res,200,indexer.pause());return true;}
      if(data?.op==="igdbIndexRetry"){json(res,200,indexer.retry());return true;}
      if(data?.op==="igdbIndexStatus"){json(res,200,indexer.status());return true;}
      if(data?.op==="linkerReset"){
        if(data.confirm!=="RESET_IGDB")throw fail(400,"Confirmation de réinitialisation requise.");
        const status=indexer.reset();snapshot=null;refreshSources();json(res,200,status);return true;
      }
      if(data?.op==="igdbLinked"){json(res,200,linkedResults(data));return true;}
      if(data?.op==="igdbReview"){json(res,200,indexer.review(Number(data.offset)||0));return true;}
      if(data?.op==="linkerExport"){
        refreshSources();
        json(res,200,{format:"arkv2-igdb-mappings",version:1,games:linker.exportGames(),links:linker.exportLinks(),results:indexer.exportResults()});return true;
      }
      if(data?.op==="linkerImportBackup"){
        if(data.format!=="arkv2-igdb-mappings"||data.version!==1)throw fail(400,"Format de sauvegarde non reconnu.");
        let imported;
        if(data.kind==="games")imported=linker.importGames(data.rows).imported;
        else if(data.kind==="links")imported=linker.importLinks(data.rows);
        else if(data.kind==="results")imported=indexer.importResults(data.rows);
        else throw fail(400,"Type de sauvegarde invalide.");
        snapshot=null;json(res,200,{imported});return true;
      }
      if(data?.op==="linkerImport"){
        const result=linker.importGames(data.games);snapshot=null;refreshSources();
        json(res,200,{...result,...summary.linker});return true;
      }
      if(data?.op==="linkerLink"||data?.op==="linkerClear"){
        refreshSources();
        if(data.op==="linkerLink")linker.manual(data.ref,data.igdbId,refs);else linker.clear(data.ref);
        indexer.wake();snapshot=null;refreshSources();json(res,200,summary.linker);return true;
      }
      if(data?.op==="search"){
        const title=String(data.title||"").trim().slice(0,200);
        const key=titleKey(title);
        if(!key)throw fail(400,"Saisis un titre de jeu.");
        const steam=validAppId(data.steamAppId)?Number(data.steamAppId):null;
        refreshSources();
        const result=sources.search(title,key,steam,titleKey);
        for(const row of result.results){const link=links.get(row.ref);if(link)row.link={...link,title:linker.game(link.id)?.title};}
        json(res,200,result);
        return true;
      }
      json(res,200,await sources.action(data||{}));
      return true;
    }
    if (route === "/ark/v1/admin/catalog" && method === "GET") {
      requireAdmin(req);
      await ensureScan();
      json(res, 200, { games: list(), sourceStats:sourceStats(), scanning: Boolean(scanning), folders: roots, importOrigins: [...allowOrigins], jobs: db.prepare("SELECT catalog_jobs.*,users.username FROM catalog_jobs JOIN users ON user_id=users.id ORDER BY created DESC LIMIT 200").all().map(row => ({ ...jobView(row), username: row.user_id.startsWith("guest-") ? "Guest " + row.user_id.slice(6,14) : row.username })) });
      return true;
    }
    if (route === "/ark/v1/admin/games" && method === "POST") {
      requireAdmin(req);
      json(res, 201, { game: saveGame(await body(req, 16384)) }); return true;
    }
    const gameMatch = /^\/ark\/v1\/admin\/games\/([a-z0-9][a-z0-9_-]{0,95})$/.exec(route);
    if (gameMatch && ["GET","PUT"].includes(method)) {
      requireAdmin(req);
      const id = gameMatch[1];
      json(res, 200, { game: method === "GET" ? adminView(find(id)) : saveGame(await body(req, 16384), id) });
      return true;
    }
    const uploadMatch = /^\/ark\/v1\/admin\/files\/([^/]+)$/.exec(route);
    if (uploadMatch && method === "PUT") {
      requireAdmin(req);
      let name;
      try { name = decodeURIComponent(uploadMatch[1]); } catch { throw fail(400, "Invalid package filename."); }
      json(res, 201, await uploadPackage(req, name)); return true;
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
  rescan().then(schedule).catch(error=>{if(!stopped) console.error(error);});
  return { handle, requireAdmin, async addRoot(directory) {
    if (scanning) await scanning;
    if (!roots.includes(directory)) roots.push(directory);
    await rescan();
    return discovered.filter(item=>item.root===directory).length;
  }, stop() { stopped = true; lifetime.abort(); activeController?.abort(); } };
}
module.exports = { createCatalog, isPackage };

