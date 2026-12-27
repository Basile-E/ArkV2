// Electron entry point. Catch errors even before the main modules and logger load.
const { app, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

let failed = false;
function failStartup(error) {
  if (failed) return;
  failed = true;
  const detail = error?.stack || String(error);
  console.error("[ArkV2] Startup failed:", detail);
  let log = "";
  try {
    log = path.join(app.getPath("appData"), "ArkV2", "startup.log");
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.appendFileSync(log, `[${new Date().toISOString()}] ${detail}\n`);
  } catch {}
  try {
    dialog.showErrorBox(
      "ArkV2 could not start",
      `${error?.message || String(error)}\n${log ? `Details: ${log}` : "See terminal output."}`
    );
  } finally {
    app.exit(1);
  }
}

console.log("[ArkV2] Starting Electron main process");
try {
  if (process.argv.includes("--arkv2-smoke-test") && process.env.ARKV2_SMOKE_PROFILE) {
    const profile = path.resolve(process.env.ARKV2_SMOKE_PROFILE);
    for (const name of ["appData", "userData"]) {
      const directory = path.join(profile, name);
      fs.mkdirSync(directory, { recursive: true });
      app.setPath(name, directory);
    }
  }
  Promise.resolve(require("./main-process")).catch(failStartup);
} catch (error) {
  failStartup(error);
}
