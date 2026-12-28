"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function normalizeOrigins(values) {
  if (!Array.isArray(values) || values.length > 30) throw Error("Configure au maximum 30 origines HTTPS.");
  return [...new Set(values.map(value => {
    if (typeof value !== "string" || value.length > 300) throw Error("Origine HTTPS invalide.");
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
      throw Error("Saisis uniquement une origine HTTPS, sans chemin ni identifiants.");
    return url.origin;
  }))];
}
function saveConfig(root, data) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const filename = path.join(root, "server-settings.json");
  const temp = filename + "." + crypto.randomUUID() + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, filename);
  } finally { try { fs.unlinkSync(temp); } catch {} }
}
function loadConfig(root) {
  const filename = path.join(root, "server-settings.json");
  let value;
  try { value = JSON.parse(fs.readFileSync(filename, "utf8")); }
  catch (error) {
    if (error.code !== "ENOENT") throw Error("Configuration ArkV2 Server illisible ; les données existantes sont conservées.");
    value = { adminToken: crypto.randomBytes(32).toString("hex"),
      registrationEnabled: true, lanEnabled: false, gamesDir: path.join(root, "games"), importOrigins: [] };
    saveConfig(root, value);
  }
  if (!value || !/^[a-f0-9]{64}$/.test(value.adminToken) ||
      typeof value.registrationEnabled !== "boolean" ||
      typeof value.gamesDir !== "string" || !path.isAbsolute(value.gamesDir))
    throw Error("Configuration ArkV2 Server invalide.");
  if (value.lanEnabled === undefined) value.lanEnabled = false; // Migrate existing installations safely.
  if (typeof value.lanEnabled !== "boolean") throw Error("Configuration réseau invalide.");
  value.additionalGamesDirs = value.additionalGamesDirs || [];
  if (!Array.isArray(value.additionalGamesDirs) || value.additionalGamesDirs.length > 30 || value.additionalGamesDirs.some(dir => typeof dir !== "string" || !path.isAbsolute(dir))) throw Error("Dossiers de jeux invalides.");
  value.importOrigins = normalizeOrigins(value.importOrigins || []);
  fs.mkdirSync(value.gamesDir, { recursive: true });
  return value;
}
module.exports = { normalizeOrigins, loadConfig, saveConfig };
