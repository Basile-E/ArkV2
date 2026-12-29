// One runtime setting for Electron, the renderer and native helpers.
const fs = require("node:fs");
const path = require("node:path");
const { isPrivateIPv4, isLoopback } = require("../../../server/network.cjs");
const DEFAULT_SERVER = "http://127.0.0.1:8787";
const isUpstream = hostname => /(^|\.)ascendara\.app$/i.test(hostname);

function normalizeServer(value) {
  const input = value === undefined || value === null || value === "" ? DEFAULT_SERVER : value;
  if (typeof input !== "string" || input.length > 1024) throw Error("Invalid server address.");
  const url = new URL(input.trim());
  const local = isLoopback(url.hostname) || isPrivateIPv4(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      isUpstream(url.hostname) || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new Error("Use HTTP with a private local IPv4 address (or localhost), or HTTPS with a remote server. No path or credentials.");
  }
  return url.origin;
}
function normalizeServerInput(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 1024) throw Error("Enter the ArkV2 Server address.");
  const input = value.trim();
  // Pasting only 192.168.x.x (or IP:port) is enough for the Windows server.
  const bare = /^(localhost|(?:\d{1,3}\.){3}\d{1,3}|\[::1\])(?::(\d{1,5}))?\/?$/i.exec(input);
  return normalizeServer(bare ? "http://" + bare[1] + ":" + (bare[2] || "8787") : input);
}
function resolveServer(directory, env = process.env) {
  let configured;
  const filename = path.join(directory, "arkv2-server.json");
  if (fs.existsSync(filename)) configured = JSON.parse(fs.readFileSync(filename, "utf8")).serverUrl;
  return normalizeServer(env.ARKV2_SERVER_URL || configured || DEFAULT_SERVER);
}
const routes = new Map([
  ["/health", ["GET"]], ["/ark/v1/catalog", ["GET"]], ["/ark/v1/catalog/search", ["POST"]], ["/ark/v1/sources/stats", ["GET"]], ["/ark/v1/games/resolve", ["POST"]], ["/ark/v1/directory", ["GET"]], ["/ark/v1/jobs", ["GET","POST"]],
  ["/ark/v1/me", ["GET"]], ["/ark/v1/register", ["POST"]], ["/ark/v1/login", ["POST"]],
  ["/ark/v1/logout", ["POST"]], ["/ark/v1/snapshot", ["GET", "PUT", "DELETE"]]
]);
async function requestArkJson(origin, route, { method = "GET", data, token } = {}, fetchImpl = globalThis.fetch, timeout = 15000) {
  if (!routes.get(route)?.includes(method)) throw Error("Invalid ArkV2 API request.");
  if (token !== undefined && (typeof token !== "string" || !(/^[a-f0-9]{64}$/.test(token) || (route === "/ark/v1/jobs" && /^guest-[a-f0-9]{64}$/.test(token))))) throw Error("Invalid ArkV2 session.");
  const body = data === undefined ? undefined : JSON.stringify(data);
  if (body && Buffer.byteLength(body) > 2 * 1024 * 1024) throw Error("Request too large.");
  const response = await fetchImpl(normalizeServer(origin) + route, {
    method, redirect: "error", signal: AbortSignal.timeout(timeout),
    headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: "Bearer " + token } : {}) },
    body
  });
  const reader = response.body?.getReader();
  if (!reader) throw Error("Empty ArkV2 response.");
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32 * 1024 * 1024) { await reader.cancel(); throw Error("ArkV2 response too large."); }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  let result;
  try { result = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Error("The address did not return an ArkV2 JSON response."); }
  if (!response.ok) throw Error(typeof result?.error === "string" ? result.error.slice(0, 500) : "Server request failed.");
  return result;
}
async function probeServer(value, fetchImpl = globalThis.fetch) {
  const url = normalizeServerInput(value);
  let info;
  try { info = await requestArkJson(url, "/health", {}, fetchImpl, 10000); }
  catch { throw Error("Cannot reach ArkV2 Server. Check its address, LAN mode, Windows private-network firewall and macOS local network permission."); }
  if (info?.service !== "ArkV2") throw Error("This address is not an ArkV2 Server.");
  return { url, info };
}
module.exports = { DEFAULT_SERVER, normalizeServer, normalizeServerInput, resolveServer, isUpstream, requestArkJson, probeServer };
