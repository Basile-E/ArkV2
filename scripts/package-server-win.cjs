"use strict";
// Independent Windows portable executable, with only Node built-ins and Electron.
// No client dependencies, native game helpers, external backend or Python/Rust.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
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
function prepareStage(release, staging = path.join(ROOT, ".cache", "arkv2-server-stage")) {
  if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
  const dir = path.join(staging, "server");
  fs.mkdirSync(dir, { recursive: true });
  for (const file of ["server.cjs","catalog.cjs","sources.cjs","discovery.cjs","network.cjs"])
    fs.copyFileSync(path.join(ROOT,"server",file), path.join(dir,file));
  for (const folder of ["dashboard","desktop"])
    fs.cpSync(path.join(ROOT,"server",folder), path.join(dir,folder), { recursive:true });
  fs.copyFileSync(path.join(ROOT,"branding","ark-icon.ico"), path.join(dir,"desktop","icon.ico"));
  fs.writeFileSync(path.join(dir,"version.json"), JSON.stringify(release, null, 2));
  fs.writeFileSync(path.join(staging,"package.json"), JSON.stringify({
    name:"arkv2-server", productName:"ArkV2 Server", version:release.version,
    description:"Private ArkV2 game catalog and download server", author:"ArkV2",
    main:"server/desktop/main.cjs", license:"CC-BY-NC-1.0", private:true
  }, null, 2));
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
module.exports = { createServerConfig, prepareStage };
