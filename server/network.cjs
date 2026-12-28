"use strict";
const net = require("node:net");
const os = require("node:os");

function ipv4(value) {
  if (typeof value !== "string") return null;
  const address = value.replace(/^::ffff:/i, "");
  return net.isIPv4(address) ? address : null;
}
function isPrivateIPv4(value) {
  const address = ipv4(value);
  if (!address) return false;
  const [a,b] = address.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
function isLoopback(value) {
  return value === "::1" || value === "[::1]" || value === "localhost" || ipv4(value)?.startsWith("127.") === true;
}
function lanAddresses(port = 8787, interfaces) {
  if (interfaces === undefined) {
    try { interfaces = os.networkInterfaces(); } catch { interfaces = {}; }
  }
  const seen = new Set(), result = [];
  for (const [name, addresses] of Object.entries(interfaces)) {
    for (const entry of addresses || []) {
      if (entry.internal || !(entry.family === "IPv4" || entry.family === 4) ||
          !isPrivateIPv4(entry.address) || seen.has(entry.address)) continue;
      seen.add(entry.address);
      result.push({ name, address: entry.address, url: "http://" + entry.address + ":" + port });
    }
  }
  return result;
}
// LAN mode: clients use private IPv4 addresses; administration remains on loopback.
// Never trust forwarded IP headers. Validate the HTTP Host as well as the actual socket.
function lanRequestAllowed(req, route) {
  const remote = req.socket.remoteAddress, local = req.socket.localAddress;
  let host;
  try {
    const url = new URL("http://" + (req.headers.host || ""));
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return false;
    host = url.hostname;
  } catch { return false; }
  const admin = route === "/admin" || route.startsWith("/admin/") ||
    ["/admin.js", "/admin.css", "/admin-icon.png"].includes(route) ||
    route === "/ark/v1/admin" || route.startsWith("/ark/v1/admin/");
  if (admin) return isLoopback(remote) && isLoopback(host);
  if (isLoopback(remote)) return isLoopback(host) || (isPrivateIPv4(host) && host === ipv4(local));
  return isPrivateIPv4(remote) && isPrivateIPv4(local) && host === ipv4(local);
}
module.exports = { isPrivateIPv4, isLoopback, lanAddresses, lanRequestAllowed };
