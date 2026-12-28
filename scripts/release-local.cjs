"use strict";
// Build on the native machine, then upload artifacts. GitHub never builds them.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync, spawnSync } = require("node:child_process");
const { resolveVersion } = require("./arkv2-version.cjs");
const ROOT = path.resolve(__dirname, "..");
const REPO = "Basile-E/ArkV2";
function capture(cmd,args) { return execFileSync(cmd,args,{cwd:ROOT,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim(); }
function run(cmd,args) {
  const result=spawnSync(cmd,args,{cwd:ROOT,stdio:"inherit"});
  if(result.error) throw result.error;
  if(result.status!==0) throw Error(cmd+" exited with "+result.status);
}
function findApp(dir) {
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    if(!entry.isDirectory()) continue;
    const candidate=path.join(dir,entry.name);
    if(entry.name.endsWith(".app")) return candidate;
    const app=findApp(candidate);if(app)return app;
  }
}
async function checksum(file) {
  const hash=crypto.createHash("sha256");
  for await(const chunk of fs.createReadStream(file)) hash.update(chunk);
  const target=file+".sha256";fs.writeFileSync(target,hash.digest("hex")+"  "+path.basename(file)+"\n");
  return target;
}
async function main() {
  const args=process.argv.slice(2);
  if(args.some(arg=>arg!=="--build-only"))throw Error("Usage: node scripts/release-local.cjs [--build-only]");
  if(!["darwin","win32"].includes(process.platform))throw Error("Run on native macOS or Windows.");
  const buildOnly=args.includes("--build-only");
  if(capture("git",["status","--porcelain","--untracked-files=no"]))throw Error("Commit local changes before building a release.");
  const sha=capture("git",["rev-parse","HEAD"]);
  const release=resolveVersion({env:{}});
  if(!buildOnly) {
    run("gh",["auth","status"]);
    if(capture("gh",["api","repos/"+REPO+"/commits/"+sha,"--jq",".sha"])!==sha)throw Error("Push the commit to GitHub first.");
  }
  // Existing build scripts must see the actual local commit, never a stale CI SHA.
  delete process.env.GITHUB_SHA;
  let file;
  if(process.platform==="darwin") {
    const dir=path.join(ROOT,"dist","desktop",release.tag);
    // Keep old packages intact: builds use the normal builder output path.
    if(fs.existsSync(dir))throw Error("Move the existing version output directory before rebuilding: "+dir);
    run(process.execPath,[path.join(ROOT,"scripts/package-mac-app.cjs")]);
    const app=findApp(dir);
    if(!app || path.basename(app)!=="ArkV2-"+release.tag+".app")throw Error("Expected ArkV2 application bundle.");
    file=path.join(dir,"ArkV2-macOS-"+release.tag+"-"+process.arch+".zip");
    run("ditto",["-c","-k","--sequesterRsrc","--keepParent",app,file]);
  } else {
    run(process.execPath,[path.join(ROOT,"scripts/package-server-win.cjs")]);
    file=path.join(ROOT,"dist","server-desktop",release.tag,"ArkV2-Server-"+release.tag+"-Windows-x64.exe");
  }
  if(!fs.existsSync(file)||fs.statSync(file).size===0)throw Error("Missing built artifact.");
  const sum=await checksum(file);
  console.log("Built "+file);
  if(buildOnly)return;
  // Both platforms upload to the same commit-specific prerelease, never overwrite.
  let existing;
  try {existing=JSON.parse(capture("gh",["release","view",release.tag,"--repo",REPO,"--json","tagName,assets"]));}catch{}
  if(!existing) {
    run("gh",["release","create",release.tag,"--repo",REPO,"--target",sha,"--title","ArkV2 "+release.tag,"--prerelease","--latest=false","--notes","Local native evaluation builds. Not automatically tested."]);
  }
  if(capture("gh",["api","repos/"+REPO+"/git/ref/tags/"+release.tag,"--jq",".object.sha"])!==sha)throw Error("Release tag does not point to this commit.");
  run("gh",["release","upload",release.tag,file,sum,"--repo",REPO]);
  run("gh",["release","view",release.tag,"--repo",REPO,"--json","url,assets"]);
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
