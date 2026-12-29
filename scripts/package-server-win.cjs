"use strict";
// Independent Windows portable executable, with only Node built-ins and Electron.
// No client dependencies, native game helpers, external backend or Python/Rust.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createRequire, isBuiltin } = require("node:module");
const { resolveVersion } = require("./arkv2-version.cjs");
const ROOT = path.resolve(__dirname, "..");

function createServerConfig({ output, release, electronVersion, icon }) {
  return {
    appId: "com.arkv2.server", productName: "ArkV2 Server", electronVersion,
    asar: true, npmRebuild: false, directories: { output },
    files: ["server/**/*", "package.json"],
    win: { icon, target: [{ target: "portable", arch: ["x64"] }] },
    portable: { artifactName: "ArkV2-Server-" + release.tag + "-Windows-${arch}.exe" },
  };
}
// Only runtime modules and packaged UI assets are included; do not copy server data.
function validateStage(staging) {
  const root = path.resolve(staging);
  const required = ["package.json", "server/version.json", "server/server.cjs",
    "server/catalog.cjs", "server/torrent.cjs", "server/sources.cjs", "server/discovery.cjs", "server/network.cjs",
    "server/linker.cjs", "server/game-linker.mjs", "server/igdb.cjs", "server/igdb-indexer.cjs", "server/linker-debug.cjs", "server/desktop/main.cjs",
    "server/desktop/config.cjs", "server/desktop/preload.cjs", "server/desktop/icon.ico",
    "server/dashboard/admin.html", "server/dashboard/admin.js",
    "server/dashboard/admin.css", "server/dashboard/admin-icon.png"];
  for (const relative of required) {
    if (!fs.existsSync(path.join(root,relative)) || !fs.statSync(path.join(root,relative)).isFile())
      throw Error("Incomplete server package: "+relative);
  }
  const modules = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      const file=path.join(dir,entry.name);
      if (entry.isDirectory()) walk(file);
      else if(entry.isFile() && entry.name.endsWith(".cjs")) modules.push(file);
    }
  }
  walk(path.join(root,"server"));
  for (const file of modules) {
    const resolve=createRequire(file).resolve;
    // The server intentionally uses literal CommonJS dependencies and built-ins only.
    for(const [,dependency] of fs.readFileSync(file,"utf8").matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g)){
      if(isBuiltin(dependency)||dependency==="electron") continue;
      if(!dependency.startsWith("."))throw Error("Unexpected server dependency: "+dependency);
      let target;
      try{target=resolve(dependency);}catch{throw Error("Missing packaged dependency "+dependency+" in "+path.relative(root,file));}
      const relative=path.relative(root,target);
      if(relative===".."||relative.startsWith(".."+path.sep)||path.isAbsolute(relative))
        throw Error("Server dependency outside packaged app: "+dependency);
    }
  }
  return modules.length;
}
function prepareStage(release, staging = path.join(ROOT, ".cache", "arkv2-server-stage")) {
  if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
  const dir = path.join(staging, "server");
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of fs.readdirSync(path.join(ROOT,"server"),{withFileTypes:true})) {
    if(entry.isFile() && /\.(?:cjs|mjs)$/.test(entry.name))
      fs.copyFileSync(path.join(ROOT,"server",entry.name), path.join(dir,entry.name));
  }
  for (const folder of ["dashboard","desktop"])
    fs.cpSync(path.join(ROOT,"server",folder), path.join(dir,folder), { recursive:true });
  fs.copyFileSync(path.join(ROOT,"branding","ark-icon.ico"), path.join(dir,"desktop","icon.ico"));
  fs.writeFileSync(path.join(dir,"version.json"), JSON.stringify(release, null, 2));
  fs.writeFileSync(path.join(staging,"package.json"), JSON.stringify({
    name:"arkv2-server", productName:"ArkV2 Server", version:release.version,
    description:"Private ArkV2 game catalog and download server", author:"ArkV2",
    main:"server/desktop/main.cjs", license:"CC-BY-NC-1.0", private:true
  }, null, 2));
  validateStage(staging);
  return staging;
}
function main() {
  if (process.platform !== "win32") throw Error("Run the Windows server build on Windows, or download its GitHub Actions artifact.");
  const release = resolveVersion();
  const staging = prepareStage(release);
  const output = path.join(ROOT,"dist","server-desktop",release.tag);
  const tools = process.env.ARKV2_SERVER_BUILD_TOOLS || ROOT;
  const electronVersion = require(require.resolve("electron/package.json", { paths: [tools] })).version;
  const builderDir = path.dirname(require.resolve("electron-builder/package.json", { paths: [tools] }));
  const config = createServerConfig({ output, release, electronVersion, icon:path.join(ROOT,"branding","ark-icon.ico") });
  const configFile = path.join(staging,"builder.json");
  fs.writeFileSync(configFile, JSON.stringify(config,null,2));
  const result = spawnSync(process.execPath, [path.join(builderDir,"cli.js"),
    "--projectDir", staging, "--config", configFile, "--win", "portable", "--x64", "--publish", "never"], { cwd:ROOT, stdio:"inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error("Windows packaging failed: " + (result.status ?? result.signal));
  console.log("ArkV2 Server " + release.tag + " in " + output);
}
if (require.main === module) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { createServerConfig, prepareStage, validateStage };

