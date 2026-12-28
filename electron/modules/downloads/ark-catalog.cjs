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
    /\.(zip|7z|rar|tar\.gz|tgz|iso|dmg|exe|msi|pkg|appimage)$/i.test(value);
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

function createTransferManager({ origin, request = api, transfer = downloadPackage, pollMs = 1200 }) {
  const jobs = new Map();
  let active = false;
  function snapshot(item) {
    const { token, owner, controller, ...view } = item;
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
    for (const [id, item] of jobs) if (jobs.size >= 200 && !["queued","preparing","downloading"].includes(item.state)) jobs.delete(id);
    const item = { id: job.id, gameId, title: job.title, directory, state: "queued", bytes: 0, total: job.total, owner: key(token), token, controller: new AbortController() };
    jobs.set(item.id, item); run().catch(() => {});
    return snapshot(item);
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
          item.state = "preparing";
          let job, retries=0;
          for (;;) {
            try {
              ({ job } = await request(origin, "/ark/v1/jobs/" + item.id, item.token, { signal }));
              retries=0;
            } catch (error) {
              if (signal.aborted || ++retries>3 || !/timeout|timed out|fetch failed/i.test(error.name+" "+error.message)) throw error;
              await delay(1500*retries,undefined,{signal});
              continue;
            }
            if (job.state === "ready") break;
            if (!["queued","preparing"].includes(job.state)) throw Error(job.error || "Server preparation stopped.");
            item.preparationBytes = job.bytes;
            item.total = job.total;
            await delay(pollMs, undefined, { signal });
          }
          item.state = "downloading"; item.total = job.total; item.bytes = 0;
          item.filePath = await transfer({ origin, job, token: item.token, directory: item.directory, signal,
            onProgress: (bytes, total) => { item.bytes = bytes; item.total = total; } });
          item.state = "complete";
        } catch (error) {
          item.state = signal.aborted ? "cancelled" : "failed";
          item.error = signal.aborted ? null : error.message;
        } finally { item.token = null; }
      }
    } finally { active = false; }
  }
  async function cancel(id, token) {
    tokenCheck(token);
    const item = jobs.get(id);
    if (!item || item.owner !== key(token) || !["queued","preparing","downloading"].includes(item.state)) throw Error("Transfer not active.");
    const queued = item.state === "queued";
    item.controller.abort();
    if (queued) { item.state = "cancelled"; item.token = null; }
    // A package already ready is kept on the server for other downloads.
    await request(origin, "/ark/v1/jobs/" + id, token, { method: "DELETE" }).catch(() => {});
    return snapshot(item);
  }
  function completedPath(id, token) {
    tokenCheck(token);
    const item = jobs.get(id);
    if (!item || item.owner !== key(token) || item.state !== "complete") return null;
    return item.filePath;
  }
  return { add, list, cancel, completedPath, hasActive: () => [...jobs.values()].some(j => ["queued","preparing","downloading"].includes(j.state)) };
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
    const options = { title: "Choose a destination for your ArkV2 game package", properties: ["openDirectory", "createDirectory"], ...(defaultPath ? { defaultPath } : {}) };
    const window = BrowserWindow.fromWebContents(event.sender);
    choosingDestination++;
    try {
      const selected = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
      if (selected.canceled || !selected.filePaths[0]) return null;
      return await manager.add(gameId, token, selected.filePaths[0]);
    } finally { choosingDestination--; }
  });
  ipcMain.handle("ark-catalog-transfers", (_, token) => manager.list(token));
  ipcMain.handle("ark-catalog-cancel", (_, id, token) => manager.cancel(id, token));
  ipcMain.handle("ark-catalog-reveal", (_, id, token) => {
    const file = manager.completedPath(id, token);
    if (!file) return false;
    shell.showItemInFolder(file); return true;
  });
}
module.exports = { createTransferManager, downloadPackage, validFilename, registerArkCatalogHandlers };
