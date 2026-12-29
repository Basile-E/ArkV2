"use strict";
// Generate one dependency-free runtime for Node/Electron and Vite. Node 24
// strips erasable TypeScript types; no network or new build dependency needed.
const fs=require("node:fs"),path=require("node:path"),{stripTypeScriptTypes}=require("node:module");
const root=path.resolve(__dirname,"..");
const source=fs.readFileSync(path.join(root,"packages/game-linker/src/index.mts"),"utf8");
const out="// Generated from packages/game-linker/src/index.mts; do not edit.\n"+stripTypeScriptTypes(source,{mode:"strip"});
const target=path.join(root,"server/game-linker.mjs");
if(process.argv.includes("--check")){
  if(fs.readFileSync(target,"utf8")!==out)throw Error("Game linker runtime is stale.");
}else fs.writeFileSync(target,out);
