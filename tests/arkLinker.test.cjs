"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {createLinker}=require("../server/linker.cjs");
test("canonical linker: multiple sources, one game each, conflicting titles and manual correction",()=>{
  const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON");
  const linker=createLinker({db,titleKey:s=>String(s||"").toLowerCase().trim()});
  linker.importGames([{id:12,name:"Example",steamAppId:100,aliases:["Alias"]},{id:13,name:"Example",steamAppId:200},{id:14,name:"Another"}]);
  const refs=[{ref:"a",title:"Example",steamAppId:100},{ref:"b",title:"Alias"},{ref:"c",title:"Example"},{ref:"d",title:"Another",igdbId:12,steamAppId:200}];
  let links=linker.rebuild(refs);
  assert.equal(links.get("a").id,12);assert.equal(links.get("b").id,12);
  assert.equal(links.has("c"),false);assert.equal(links.has("d"),false);
  linker.manual("c",13,refs);linker.manual("c",14,refs);
  links=linker.rebuild(refs);assert.equal(links.get("c").id,14);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM source_game_links WHERE ref='c'").get().n,1);
  linker.clear("c");assert.equal(linker.rebuild(refs).has("c"),false);
  db.close();
});
