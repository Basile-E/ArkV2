"use strict";
const fs = require("node:fs");
const fsp = fs.promises;
const path = require("node:path");
const crypto = require("node:crypto");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { setTimeout: delay } = require("node:timers/promises");

const ID = /^[a-f0-9-]{36}$/;
const GAME_ID = /^[a-z0-9][a-z0-9_-]{0,95}$/;
const TOKEN = /^(?:guest-)?[a-f0-9]{64}$/;
function validFilename(value) {
  return typeof value === "string" && value.length <= 184 && !value.startsWith(".") &&
    !/[/\\\x00-\x1f\x7f:<>|"*?]/.test(value) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(value) &&
    /\.(zip|7z|rar|tar\.gz|tgz|iso|dmg|exe|msi|pkg|appimage|arkdata)$/i.test(value);
}
const key = token => crypto.createHash("sha256").update(token).digest("hex");
function tokenCheck(token) { if (typeof token !== "string" || !TOKEN.test(token)) throw Error("Invalid ArkV2 transfer identity."); }
async function api(origin, route, token, { method = "GET", data, signal } = {}) {
  const res = await fetch(origin + route, {
    method, redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    headers: { Authorization: "Bearer " + token, ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "Server request failed.");
  return result;
}

async function downloadFolder({origin,job,token,directory,signal=new AbortController().signal,onProgress=()=>{},fetchImpl=globalThis.fetch}) {
  tokenCheck(token);
  const valid=s=>typeof s==="string" && s.length>0 && s.length<=255 &&
    !/[\\/:*?"<>|\x00-\x1f]/.test(s) && !/[. ]$/.test(s) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s);
  if (!ID.test(job.id)||!GAME_ID.test(job.gameId)||!valid(job.fileName)) throw Error("Invalid folder");
  const base=origin+"/ark/v1/jobs/"+job.id;
  const root=await fsp.realpath(directory), final=path.join(root,job.fileName);
  const stat=async p=>fsp.lstat(p).catch(e=>{if(e.code!=="ENOENT") throw e;return null;});
  if(await stat(final)) throw Error("Destination already exists. Choose another folder.");
  const headers={Authorization:"Bearer "+token};
  const get=async (route,extra={})=>{
    const response=await fetchImpl(base+route,{headers:{...headers,...extra},redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(120000)])});
    if(response.status!==200) throw Error("Transfer HTTP "+response.status);
    return response;
  };
  const manifest=async()=> (await get("/manifest")).json();
  const {revision,total,files}=await manifest();
  if(!Array.isArray(files)||files.length>100000||!files.length||!Number.isSafeInteger(total)||total<0||total>1024**4||
    key(JSON.stringify(files))!==revision) throw Error("Invalid manifest");
  let sum=0;
  const names=new Set();
  for(const f of files){
    const normalized=String(f.rel).normalize("NFC").toLowerCase();
    if(typeof f.rel!=="string"||!f.rel.split("/").every(valid)||names.has(normalized)||!Number.isSafeInteger(f.size)||f.size<0||f.offset!==sum) throw Error("Invalid game path or size");
    names.add(normalized); sum+=f.size;
  }
  if(sum!==total) throw Error("Invalid total");
  const stage=path.join(root,".ark-part-"+key(JSON.stringify([origin,job.gameId,revision])));
  async function ensureDir(dir){
    try {await fsp.mkdir(dir,{mode:0o700});} catch(e){if(e.code!=="EEXIST") throw e;}
    if(!(await fsp.lstat(dir)).isDirectory()||await fsp.realpath(dir)!==dir) throw Error("Unsafe destination");
  }
  await ensureDir(stage);
  for(const [index,f] of files.entries()){
    signal.throwIfAborted();
    const parts=f.rel.split("/"), name=parts.pop();
    let dir=stage;
    for(const part of parts){dir=path.join(dir,part);await ensureDir(dir);}
    const dest=path.join(dir,name), previous=await stat(dest);
    if(previous&&(!previous.isFile()||previous.nlink!==1||previous.size>f.size)) throw Error("Unsafe partial file");
    const handle=await fsp.open(dest,fs.constants.O_WRONLY|fs.constants.O_APPEND|(fs.constants.O_NOFOLLOW||0)|(previous?0:fs.constants.O_CREAT|fs.constants.O_EXCL),0o600);
    try {
      const block=4*1024*1024;
      let pos=previous?.size||0;
      if(pos!==f.size && pos%block) {pos-=pos%block;await handle.truncate(pos);}
      onProgress(f.offset+pos,total);
      while(pos<f.size){
        let data;
        for(let attempt=0;;attempt++){
          try {
            const response=await get("/parts/"+index+"/"+pos,{"If-Match":'"'+revision+'"'});
            const expected=Math.min(block,f.size-pos);
            if(Number(response.headers.get("content-length"))!==expected) throw Error("Invalid block length");
            data=Buffer.from(await response.arrayBuffer());
            if(data.length!==expected||key(data)!==response.headers.get("x-arkv2-sha256")) throw Error("Block checksum mismatch");
            break;
          } catch(error) {
            if(signal.aborted||attempt>=3) throw error;
            await delay(1000*(attempt+1),undefined,{signal});
            if(error.message==="Transfer HTTP 409" && (await manifest()).revision!==revision) throw Error("Game changed. Restart download.");
          }
        }
        signal.throwIfAborted();
        await handle.writeFile(data,{signal});
        pos+=data.length; onProgress(f.offset+pos,total);
      }
    } finally {await handle.close();}
  }
  signal.throwIfAborted();
  if(await stat(final)) throw Error("Destination already exists");
  await fsp.rename(stage,final);
  return final;
}

async function downloadPackage({ origin, job, token, directory, signal, onProgress = () => {}, fetchImpl = globalThis.fetch }) {
  tokenCheck(token);
  if (!ID.test(job.id) || !validFilename(job.fileName) || !Number.isSafeInteger(job.total) || job.total <= 0)
    throw Error("Invalid file metadata from the ArkV2 server.");
  const root = await fsp.realpath(directory);
  if (!(await fsp.stat(root)).isDirectory()) throw Error("Destination is not a directory.");
  const finalPath = path.join(root, job.fileName);
  try { await fsp.lstat(finalPath); throw Error("A file with this name already exists. Choose another folder."); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const temp = path.join(root, ".ark-transfer-" + crypto.randomUUID() + ".part");
  const idle = new AbortController();
  const combined = signal ? AbortSignal.any([signal, idle.signal]) : idle.signal;
  let timer;
  const reset = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(), 60000); };
  reset();
  let bytes = 0;
  try {
    const response = await fetchImpl(origin + "/ark/v1/jobs/" + job.id + "/file", {
      headers: { Authorization: "Bearer " + token, "Accept-Encoding": "identity" }, redirect: "error", signal: combined
    });
    const length = Number(response.headers.get("content-length"));
    const expectedHash = response.headers.get("x-arkv2-sha256");
    if (response.status !== 200 || !response.body || length !== job.total || (expectedHash && !/^[a-f0-9]{64}$/i.test(expectedHash))) {
      await response.body?.cancel().catch(() => {});
      throw Error("Server did not return the expected package.");
    }
    const hash = crypto.createHash("sha256");
    let last = 0;
    const counter = new Transform({ transform(chunk, _, cb) {
      reset();
      bytes += chunk.length;
      if (bytes > job.total) return cb(Error("Package exceeded expected size."));
      hash.update(chunk);
      if (Date.now() - last > 200) { last = Date.now(); onProgress(bytes, job.total); }
      cb(null, chunk);
    } });
    await pipeline(Readable.fromWeb(response.body), counter, fs.createWriteStream(temp, { flags: "wx", mode: 0o600 }), { signal: combined });
    if (bytes !== job.total || (expectedHash && hash.digest("hex") !== expectedHash.toLowerCase())) throw Error("Package integrity check failed.");
    if (combined.aborted) throw Error("Transfer cancelled.");
    // Exclusive publish leaves existing files untouched, even during concurrent writes.
    await fsp.link(temp, finalPath);
    onProgress(bytes, job.total);
    return finalPath;
  } finally { clearTimeout(timer); idle.abort(); await fsp.unlink(temp).catch(() => {}); }
}

// A stable staging file is keyed by the server, release identity and ETag.
// Old servers keep the former verified one-shot path; new ones support HTTP ranges.
async function downloadResumablePackage({origin,job,token,directory,signal,onProgress=()=>{},fetchImpl=globalThis.fetch}) {
  tokenCheck(token);
  if(!ID.test(job.id)||!GAME_ID.test(job.gameId)||!validFilename(job.fileName)||!Number.isSafeInteger(job.total)||job.total<=0)throw Error("Invalid file metadata.");
  const root=await fsp.realpath(directory), final=path.join(root,job.fileName);
  const stat=async p=>fsp.lstat(p).catch(e=>{if(e.code!=="ENOENT")throw e;return null;});
  if(await stat(final))throw Error("Destination already exists. Choose another folder.");
  const url=origin+"/ark/v1/jobs/"+job.id+"/file", headers={Authorization:"Bearer "+token,"Accept-Encoding":"identity"};
  const head=await fetchImpl(url,{method:"HEAD",headers,redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
  if(!head.ok)throw Error("Server HTTP "+head.status);
  const etag=head.headers.get("etag"), sha=head.headers.get("x-arkv2-sha256");
  if(!etag||head.headers.get("accept-ranges")!=="bytes")return downloadPackage({origin,job,token,directory,signal,onProgress,fetchImpl});
  if(!/^"[a-f0-9]{64}"$/.test(etag)||Number(head.headers.get("content-length"))!==job.total||sha&&!/^[a-f0-9]{64}$/i.test(sha))throw Error("Invalid package metadata.");
  const stage=path.join(root,".ark-transfer-"+key(JSON.stringify([origin,job.gameId,job.fileName,etag]))+".part");
  const existing=await stat(stage);
  if(existing&&(!existing.isFile()||existing.nlink!==1||existing.size>job.total))throw Error("Unsafe partial file.");
  const fh=await fsp.open(stage,fs.constants.O_WRONLY|fs.constants.O_APPEND|(fs.constants.O_NOFOLLOW||0)|(existing?0:fs.constants.O_CREAT|fs.constants.O_EXCL),0o600);
  let bytes=existing?.size||0, timer, corrupt=false;
  const idle=new AbortController(), combined=AbortSignal.any([signal,idle.signal]);
  const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>idle.abort(),60000);};
  try{
    onProgress(bytes,job.total);
    if(bytes<job.total){
      reset();
      const response=await fetchImpl(url,{headers:{...headers,"If-Match":etag,...(bytes?{Range:"bytes="+bytes+"-"}:{})},redirect:"error",signal:combined});
      const length=job.total-bytes;
      if(response.status!==(bytes?206:200)||response.headers.get("etag")!==etag||
          Number(response.headers.get("content-length"))!==length||
          bytes&&response.headers.get("content-range")!=="bytes "+bytes+"-"+(job.total-1)+"/"+job.total||!response.body){
        await response.body?.cancel().catch(()=>{});throw Error("Server rejected resume (HTTP "+response.status+").");
      }
      for await(const chunk of response.body){
        combined.throwIfAborted();reset();
        if(bytes+chunk.length>job.total){corrupt=true;throw Error("Package exceeded expected size.");}
        await fh.writeFile(chunk);bytes+=chunk.length;onProgress(bytes,job.total);
      }
    }
    if(bytes!==job.total)throw Error("Transfer interrupted. Resume to continue.");
    combined.throwIfAborted();
    if(sha){
      const hash=crypto.createHash("sha256");
      for await(const chunk of fs.createReadStream(stage,{signal:combined}))hash.update(chunk);
      if(hash.digest("hex")!==sha.toLowerCase()){corrupt=true;throw Error("Package integrity check failed. Retry from the beginning.");}
    }
    await fh.close();
    signal.throwIfAborted();
    await fsp.link(stage,final);
    await fsp.unlink(stage);onProgress(bytes,job.total);return final;
  }finally{clearTimeout(timer);idle.abort();await fh.close().catch(()=>{});if(corrupt)await fsp.unlink(stage).catch(()=>{});}
}

function createTransferManager({ origin, request = api, transfer = downloadResumablePackage, pollMs = 1200 }) {
  const jobs = new Map();
  let active = false;
  function snapshot(item) {
    const { token, owner, controller, intent, sample, ...view } = item;
    return view;
  }
  function list(token) {
    tokenCheck(token);
    const owner = key(token);
    return [...jobs.values()].filter(item => item.owner === owner).map(snapshot).reverse();
  }
  async function add(gameId, token, directory) {
    tokenCheck(token);
    if (!GAME_ID.test(gameId)) throw Error("Invalid game ID.");
    if ([...jobs.values()].filter(j => ["queued","preparing","downloading"].includes(j.state)).length >= 30)
      throw Error("Client transfer queue is full.");
    const duplicate=[...jobs.values()].find(j=>j.owner===key(token)&&j.gameId===gameId&&["queued","preparing","downloading","pausing","paused","resuming"].includes(j.state));
    if(duplicate)return snapshot(duplicate);
    const started=Date.now();
    let job;
    try {
      ({job}=await request(origin, "/ark/v1/jobs", token, { method: "POST", data: { gameId } }));
    } catch (error) {
      if (!/timeout|timed out|fetch failed/i.test(error.name+" "+error.message)) throw error;
      const result = await request(origin, "/ark/v1/jobs", token);
      job=result.jobs.find(j=>j.gameId===gameId && (["queued","preparing"].includes(j.state) || (j.state==="ready" && Date.parse(j.updated)>=started-5000)));
      if (!job) throw error;
    }
    if (!job || !ID.test(job.id)) throw Error("Invalid server response.");
    const existing = jobs.get(job.id);
    if (existing && ["queued","preparing","downloading"].includes(existing.state)) return snapshot(existing);
    for (const [id, item] of jobs) if (jobs.size >= 200 && !["queued","preparing","downloading","paused","pausing"].includes(item.state)) jobs.delete(id);
    const item = { id: job.id, direct: job.direct, gameId, title: job.title, directory, state: "queued", bytes: 0, speed:0, eta:null, total: job.total, serverId:job.id, owner: key(token), token, controller: new AbortController() };
    jobs.set(item.id, item); run().catch(() => {});
    return snapshot(item);
  }
  function progress(item,bytes,total){
    const time=Date.now(), previous=item.sample;
    if(!previous||bytes<previous.bytes){item.sample={time,bytes};item.speed=0;}
    else if(time-previous.time>=500){
      const rate=(bytes-previous.bytes)*1000/(time-previous.time);
      item.speed=item.speed?item.speed*.65+rate*.35:rate;
      item.sample={time,bytes};
    }
    item.bytes=bytes;item.total=total;
    item.eta=item.speed>0&&total>bytes?Math.ceil((total-bytes)/item.speed):null;
  }
  async function run() {
    if (active) return;
    active = true;
    try {
      for (;;) {
        const item = [...jobs.values()].find(j => j.state === "queued");
        if (!item) return;
        const { signal } = item.controller;
        try {
          item.state = item.direct ? "downloading" : "preparing";
          let job, retries=0;
          for (;;) {
            try {
              ({ job } = await request(origin, "/ark/v1/jobs/" + item.serverId, item.token, { signal }));
              retries=0;
            } catch (error) {
              if (signal.aborted || ++retries>3 || !/timeout|timed out|fetch failed/i.test(error.name+" "+error.message)) throw error;
              await delay(1500*retries,undefined,{signal});
              continue;
            }
            if (job.state === "ready") break;
            if (!["queued","preparing"].includes(job.state)) throw Error(job.error || "Server preparation stopped.");
            item.preparationBytes = job.bytes;
            progress(item,job.bytes,job.total);
            await delay(pollMs, undefined, { signal });
          }
          item.state = "downloading"; item.total = job.total; item.bytes=0; item.sample=null; item.speed=0; item.eta=null;
          item.filePath = await (job.direct ? downloadFolder : transfer)({ origin, job, token: item.token, directory: item.directory, signal,
            onProgress: (bytes, total) => progress(item,bytes,total) });
          item.state = "complete";
        } catch (error) {
          item.state = signal.aborted ? item.intent==="pause"?"paused":"cancelled" : "failed";
          item.error = signal.aborted ? null : error.message;
        } finally {
          item.speed=0;item.eta=null;item.sample=null;
          const state=item.state==="complete"?"sent":item.state==="paused"?"paused":"interrupted";
          const reportToken=item.token, reportId=item.serverId, reportBytes=item.bytes||0;
          item.token = null;
          Promise.resolve().then(()=>request(origin,"/ark/v1/jobs/"+reportId+"/transfer-status",reportToken,{method:"POST",data:{state,bytes:reportBytes}})).catch(()=>{});
        }
      }
    } finally { active = false; }
  }
  function own(id,token){tokenCheck(token);const item=jobs.get(id);if(!item||item.owner!==key(token))throw Error("Transfer not found.");return item;}
  async function pause(id,token){
    const item=own(id,token);
    if(!["queued","preparing","downloading"].includes(item.state))throw Error("Transfer not active.");
    const queued=item.state==="queued";item.intent="pause";item.state=queued?"paused":"pausing";item.controller.abort();
    if(queued)item.token=null;
    return snapshot(item);
  }
  async function resume(id,token){
    const item=own(id,token);
    if(!["paused","failed","cancelled"].includes(item.state))throw Error("Transfer cannot resume.");
    const previous=item.state;item.state="resuming";
    let job;
    try{
    try{({job}=await request(origin,"/ark/v1/jobs/"+item.serverId,token));}catch{}
    if(!job||["failed","cancelled"].includes(job.state)){
      ({job}=await request(origin,"/ark/v1/jobs",token,{method:"POST",data:{gameId:item.gameId}}));
    }
    if(!job||!ID.test(job.id))throw Error("Invalid server response.");
    item.serverId=job.id;item.direct=job.direct;item.controller=new AbortController();item.token=token;item.intent=null;item.error=null;item.state="queued";
    run().catch(()=>{});return snapshot(item);
    }catch(error){item.state=previous;item.error=error.message;throw error;}
  }
  async function cancel(id, token) {
    tokenCheck(token);
    const item = jobs.get(id);
    if (!item || item.owner !== key(token) || !["queued","preparing","downloading","paused","pausing"].includes(item.state)) throw Error("Transfer not active.");
    const queued = ["queued","paused"].includes(item.state);
    item.intent="cancel"; item.controller.abort();
    if (queued) { item.state = "cancelled"; item.token = null; }
    // A package already ready is kept on the server for other downloads.
    await request(origin, "/ark/v1/jobs/" + item.serverId, token, { method: "DELETE" }).catch(() => {});
    return snapshot(item);
  }
  function completedPath(id, token) {
    tokenCheck(token);
    const item = jobs.get(id);
    if (!item || item.owner !== key(token) || item.state !== "complete") return null;
    return item.filePath;
  }
  return { add, list, cancel, pause, resume, completedPath, hasActive: () => [...jobs.values()].some(j => ["queued","preparing","downloading","pausing","paused","resuming"].includes(j.state)) };
}

function registerArkCatalogHandlers() {
  const { ipcMain, dialog, BrowserWindow, shell, app } = require("electron");
  const { API_URL, TIMESTAMP_FILE } = require("../core/config");
  const { getSettingsManager } = require("../core/settings");
  const manager = createTransferManager({ origin: API_URL });
  const { probeServer, requestArkJson } = require("../core/ark-server");
  let switching = false, choosingDestination = 0;
  // Keep Ark account/catalog API calls in the native process. Chromium's LAN
  // request permission and CORS do not interfere, and the origin is fixed here.
  ipcMain.handle("arkv2-api-request", (_, route, options) => requestArkJson(API_URL, route, options));
  ipcMain.handle("arkv2-server-save", async (_, value) => {
    if (switching) throw Error("A server connection is already in progress.");
    if (manager.hasActive() || choosingDestination) throw Error("Finish or cancel active transfers before changing server.");
    switching = true;
    try {
      const { url, info } = await probeServer(value);
      if (url === API_URL) { switching = false; return { url, info, restarting: false }; }
      const dir = path.dirname(TIMESTAMP_FILE);
      await fsp.mkdir(dir, { recursive: true });
      const target = path.join(dir, "arkv2-server.json");
      const temp = target + "." + crypto.randomUUID() + ".tmp";
      try {
        await fsp.writeFile(temp, JSON.stringify({ serverUrl: url }) + "\n", { flag: "wx", mode: 0o600 });
        await fsp.rename(temp, target);
      } finally { await fsp.unlink(temp).catch(() => {}); }
      // config.js exports the origin for the native helpers via the environment.
      // Set the new value before relaunch, so the old one cannot override the file.
      process.env.ARKV2_SERVER_URL = url;
      setTimeout(() => { app.isQuitting = true; app.relaunch(); app.quit(); }, 600);
      return { url, info, restarting: true };
    } catch (error) { switching = false; throw error; }
  });
  ipcMain.handle("ark-catalog-start", async (event, gameId, token) => {
    if (switching) throw Error("Wait for the server connection to finish.");
    tokenCheck(token);
    if (!GAME_ID.test(gameId)) throw Error("Invalid game ID.");
    const defaultPath = getSettingsManager().getSetting("downloadDirectory");
    const options = { title: "Choose the same destination to resume an interrupted game", properties: ["openDirectory", "createDirectory"], ...(defaultPath ? { defaultPath } : {}) };
    const window = BrowserWindow.fromWebContents(event.sender);
    choosingDestination++;
    try {
      const selected = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
      if (selected.canceled || !selected.filePaths[0]) return null;
      return await manager.add(gameId, token, selected.filePaths[0]);
    } finally { choosingDestination--; }
  });
  ipcMain.handle("ark-catalog-transfers", (_, token) => manager.list(token));
  ipcMain.handle("ark-catalog-pause", (_, id, token) => manager.pause(id, token));
  ipcMain.handle("ark-catalog-resume", (_, id, token) => manager.resume(id, token));
  ipcMain.handle("ark-catalog-cancel", (_, id, token) => manager.cancel(id, token));
  ipcMain.handle("ark-catalog-reveal", (_, id, token) => {
    const file = manager.completedPath(id, token);
    if (!file) return false;
    shell.showItemInFolder(file); return true;
  });
}
module.exports = { downloadResumablePackage, downloadFolder, createTransferManager, downloadPackage, validFilename, registerArkCatalogHandlers };
