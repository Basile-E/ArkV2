// One runtime setting for Electron, the renderer and native helpers.
const fs = require("node:fs");
const path = require("node:path");
const DEFAULT_SERVER = "http://127.0.0.1:8787";
const isUpstream = hostname => /(^|\.)ascendara\.app$/i.test(hostname);

function normalizeServer(value) {
  const url = new URL(value || DEFAULT_SERVER);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      isUpstream(url.hostname) || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new Error("ArkV2 server must be an HTTPS origin or an HTTP loopback origin, without credentials or a path.");
  }
  return url.origin;
}
function resolveServer(directory, env = process.env) {
  let configured;
  const filename = path.join(directory, "arkv2-server.json");
  if (fs.existsSync(filename)) configured = JSON.parse(fs.readFileSync(filename, "utf8")).serverUrl;
  return normalizeServer(env.ARKV2_SERVER_URL || configured || DEFAULT_SERVER);
}
module.exports = { DEFAULT_SERVER, normalizeServer, resolveServer, isUpstream };
