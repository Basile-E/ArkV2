"use strict";
// Assemble prebuilt Electron ZIPs locally and upload verified assets. No Actions.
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
async function verify(file) {
  if(!fs.existsSync(file)||fs.statSync(file).size===0)throw Error("Missing built archive: "+file);
  const sum=file+".sha256";
  const hash=crypto.createHash("sha256");
  for await(const chunk of fs.createReadStream(file))hash.update(chunk);
  if(fs.readFileSync(sum,"utf8").trim()!==hash.digest("hex")+"  "+path.basename(file))throw Error("Checksum mismatch: "+file);
  return [file,sum];
}
async function main() {
  const args=process.argv.slice(2);
  const defaultTarget=process.platform==="darwin"?"darwin-"+process.arch:process.platform==="win32"?"win32-x64":null;
  const targetArg=args.find(arg=>arg.startsWith("--target="));
  const targets=targetArg?[targetArg.split("=")[1]]:defaultTarget?[defaultTarget]:["win32-x64","darwin-arm64"];
  if(args.some(arg=>!["--build-only","--upload-only",targetArg].includes(arg))||targets.some(t=>!["win32-x64","darwin-arm64","darwin-x64"].includes(t))|| (args.includes("--build-only")&&args.includes("--upload-only")))throw Error("Usage: yarn release:local [--target=win32-x64|darwin-arm64|darwin-x64] [--build-only|--upload-only]");
  const buildOnly=args.includes("--build-only");
  const uploadOnly=args.includes("--upload-only");
  if(capture("git",["status","--porcelain"]))throw Error("Commit local changes before building a release.");
  const sha=capture("git",["rev-parse","HEAD"]);
  delete process.env.GITHUB_SHA;
  const release=resolveVersion({env:{}});
  if(!buildOnly) {
    run("gh",["auth","status"]);
    if(capture("gh",["api","repos/"+REPO+"/commits/"+sha,"--jq",".sha"])!==sha)throw Error("Push the commit to GitHub first.");
  }
  if(!uploadOnly&&targets.some(t=>t.startsWith("darwin")))run(process.execPath,[path.join(ROOT,"node_modules/vite/bin/vite.js"),"build"]);
  const python=process.env.ARKV2_PYTHON|| (process.platform==="win32"?"python":"python3");
  const assets=[];
  for(const target of targets) {
    if(!uploadOnly)run(python,["scripts/pack-portable.py","--target",target]);
    const name=target==="win32-x64"?"ArkV2-Server-"+release.tag+"-Windows-x64.zip":"ArkV2-macOS-"+release.tag+"-"+target.split("-")[1]+".zip";
    assets.push(...await verify(path.join(ROOT,"dist","portable",release.tag,name)));
  }
  if(buildOnly)return;
  let existing;
  try {existing=JSON.parse(capture("gh",["release","view",release.tag,"--repo",REPO,"--json","tagName,assets"]));}catch{}
  if(!existing)run("gh",["release","create",release.tag,...assets,"--repo",REPO,"--target",sha,"--title","ArkV2 "+release.tag,"--prerelease","--latest=false","--notes","Local portable ZIP evaluation builds. Extract the entire archive. macOS ad-hoc signed, Windows unsigned; native startup has not been validated."]);
  else {
    if(capture("gh",["api","repos/"+REPO+"/git/ref/tags/"+release.tag,"--jq",".object.sha"])!==sha)throw Error("Release tag does not point to this commit.");
    run("gh",["release","upload",release.tag,...assets,"--repo",REPO]);
  }
  run("gh",["release","view",release.tag,"--repo",REPO,"--json","url,assets"]);
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
