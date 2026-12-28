// Pick the same bundled artwork for windows and the tray in development and
// packaged builds. Never fall back to upstream artwork or a remote URL.
const path = require("node:path");
const { app } = require("electron");

function getAppIconPath({
  platform = process.platform,
  packaged = app.isPackaged,
  resourcesPath = process.resourcesPath,
} = {}) {
  const windows = platform === "win32";
  if (packaged) return path.join(resourcesPath, windows ? "icon.ico" : "icon.png");
  const root = path.join(__dirname, "../../..");
  return windows
    ? path.join(root, "branding", "ark-icon.ico")
    : path.join(root, "src", "public", "icon.png");
}

module.exports = { getAppIconPath };
