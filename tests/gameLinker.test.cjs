"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {execFileSync}=require("node:child_process");
const {parseTitle,normalizeTitle,compareIdentity,rankCandidates,nativeId,localIdentity}=require("../server/game-linker.mjs");
const {createLinker}=require("../server/linker.cjs");
const {createIgdbIndexer}=require("../server/igdb-indexer.cjs");
const game=(id,title,extra={})=>({id,title,...extra});
const epoch=year=>Date.UTC(year,0,1)/1000;

test("generated runtime is synchronized with TypeScript source",()=>{
  execFileSync(process.execPath,["scripts/build-game-linker.cjs","--check"],{cwd:require("node:path").resolve(__dirname,"..")});
});
test("generated runtime check is cross-platform and still rejects real drift",t=>{
  const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
  const root=path.resolve(__dirname,"..");
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"ark-linker-crlf-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  for(const name of ["scripts/build-game-linker.cjs","packages/game-linker/src/index.mts","server/game-linker.mjs"]){
    const target=path.join(temp,name);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    const text=fs.readFileSync(path.join(root,name),"utf8").replace(/\r?\n/g,"\r\n");
    fs.writeFileSync(target,text);
  }
  const args=[path.join(temp,"scripts/build-game-linker.cjs"),"--check"];
  execFileSync(process.execPath,args,{stdio:"pipe"});
  fs.appendFileSync(path.join(temp,"server/game-linker.mjs"),"\r\n// unexpected drift\r\n");
  assert.throws(()=>execFileSync(process.execPath,args,{stdio:"pipe"}),/Game linker runtime is stale/);
});
test("Unicode, punctuation, versions and release years are separate from identity",()=>{
  assert.equal(normalizeTitle("Pokémon™ & 龍"),"pokemon and 龍");
  assert.equal(parseTitle("Civilization VI v1.2.3").key,"civilization 6");
  assert.equal(parseTitle("Game V 1.2.3").key,"game 5");
  assert.equal(parseTitle("Example (2016)").year,2016);
  assert.equal(parseTitle("Example (2016)").key,"example");
  assert.equal(parseTitle("Cyberpunk 2077").key,"cyberpunk 2077");
  assert.equal(parseTitle("Game 3.5").key,"game 3 5");
  assert.equal(parseTitle("Example Definitive Edition").key,"example definitive edition");
  assert.deepEqual(localIdentity("Example [igdb-42]"),{title:"Example",igdbId:42});
  assert.equal(localIdentity("Example [igdb-42] [igdb-43]").igdbId,undefined);
});
test("exact identity or official alias may link; close titles never auto-link",()=>{
  assert.equal(rankCandidates({title:"Civilization 6"},[game(1,"Civilization VI")]).selected.id,1);
  assert.equal(rankCandidates({title:"ポケモン"},[game(2,"Pokémon",{aliases:["ポケモン"]})]).selected.id,2);
  for(const [left,right] of [
    ["Hades","Hades II"],["Portal 2","Portal"],["Final Fantasy VII","Final Fantasy VII Remake"],
    ["Example","Example Deluxe Edition"],["Example","Example: New Journey"],["Example 3.5","Example"],
    ["Example","Example Demo"],["Marvellous Game","Marvelous Game"]
  ]){
    assert.equal(rankCandidates({title:left},[game(1,right)]).selected,null,left);
  }
  assert.equal(compareIdentity({title:"Example"},game(1,"Example",{gameType:1})).eligible,false);
});
test("homonyms, year, platform, external identifiers and conflicts",()=>{
  const games=[game(1,"Doom",{releaseDate:epoch(1993),steamIds:[100],platformIds:[6]}),game(2,"Doom",{releaseDate:epoch(2016),steamIds:[200],platformIds:[6]})];
  assert.equal(rankCandidates({title:"Doom"},games).selected,null);
  assert.equal(rankCandidates({title:"Doom (2016)"},games).selected.id,2);
  assert.equal(rankCandidates({title:"Doom",year:2016},games).selected.id,2);
  assert.equal(rankCandidates({title:"Doom",steamAppId:100,year:2016},games).selected,null);
  assert.equal(rankCandidates({title:"Doom",steamAppId:100,igdbId:2},games).selected,null);
  assert.equal(rankCandidates({title:"Doom",platformId:48,steamAppId:100},games).selected,null);
  assert.equal(rankCandidates({title:"Doom",year:2016},[game(3,"Doom")]).selected,null);
  assert.equal(rankCandidates({title:"Other",gogId:"9876543210"},[game(3,"Example",{gogIds:["9876543210"]})]).selected.id,3);
  assert.equal(nativeId("18446744073709551616"),null);
});
test("SQLite keeps manual links and exclusions; diagnostics explain contradictory matches",()=>{
  const db=new DatabaseSync(":memory:");const linker=createLinker({db,titleKey:s=>s});
  linker.importGames([{id:1,title:"Doom",first_release_date:epoch(1993)},{id:2,title:"Doom",first_release_date:epoch(2016)}]);
  const refs=[{ref:"a",title:"Doom (2016)"},{ref:"b",title:"Doom"},{ref:"c",title:"Doom (1993)"}];
  assert.equal(linker.rebuild(refs).get("a").id,2);assert.equal(linker.match(refs[1]),null);
  assert.equal(linker.compare(refs[0],linker.game(1)).conflicts[0],"Année contradictoire");
  linker.manual("b",1,refs);linker.exclude("c",1,refs);
  const links=linker.rebuild(refs);
  assert.equal(links.get("b").method,"manual");assert.equal(links.has("c"),false);
  db.close();
});
test("indexer separates annual homonyms, persists evidence on review and never authorizes a fuzzy title",async()=>{
  const db=new DatabaseSync(":memory:");
  const refs=[{ref:"a",title:"Doom (2016)"},{ref:"b",title:"Doom (1993)"},{ref:"c",title:"Doom II"},{ref:"d",title:"Doom"}];
  let index;const linker=createLinker({db,titleKey:s=>s,outcomeFor:r=>index?.outcome(r)});
  index=createIgdbIndexer({db,linker,getRefs:()=>refs,onChange:()=>{},signal:new AbortController().signal,autoSchedule:false,igdb:{
    status:()=>({configured:true}),lookup:async()=>({games:[{id:1,name:"Doom",first_release_date:epoch(1993)},{id:2,name:"Doom",first_release_date:epoch(2016)}]})
  }});
  index.start();for(let i=0;i<4;i++)await index.tick();
  const links=linker.rebuild(refs);
  assert.equal(links.get("a").id,2);assert.equal(links.get("b").id,1);assert.equal(links.has("c"),false);assert.equal(links.has("d"),false);
  assert.equal(index.review().total,2);
  assert.ok(index.review().items.every(i=>i.candidates.every(c=>Number.isFinite(c.score))));
  index.close();db.close();
});
test("safe local discovery enters the same review flow without exposing paths or changing transfer eligibility",async t=>{
  const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),{setTimeout:delay}=require("node:timers/promises");
  const {createCatalog}=require("../server/catalog.cjs");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ark-local-linker-")),local=path.join(dir,"Example Adventure");
  fs.mkdirSync(local);fs.writeFileSync(path.join(local,"ExampleAdventure.exe"),"synthetic executable");
  const db=new DatabaseSync(":memory:");db.exec("CREATE TABLE users(id TEXT PRIMARY KEY)");
  const adminToken="local-linker-fixture-token";
  const catalog=createCatalog({db,gamesDir:dir,adminToken});
  t.after(()=>{catalog.stop();db.close();fs.rmSync(dir,{recursive:true,force:true});});
  async function call(data){
    let result;await catalog.handle({req:{method:"POST",headers:{authorization:"Bearer "+adminToken}},route:"/ark/v1/admin/sources",body:async()=>data,json:(_,__,obj)=>result=obj});return result;
  }
  let status;
  for(let i=0;i<50;i++){status=await call({op:"igdbIndexStatus"});if(status.total)break;await delay(20);}
  assert.equal(status.total,1);
  const preview=await call({op:"linkerDebug",game:{id:99,title:"Example Adventure"}});
  assert.equal(preview.recommended,1);assert.equal(preview.items[0].sourceName,"Bibliothèque locale");assert.equal(preview.items[0].local,true);
  assert.ok(!JSON.stringify(preview).includes(dir));
  const run=await call({op:"linkerDebug",action:"run",game:{id:99,title:"Example Adventure"}});
  assert.equal(run.applied,1);
  let result;await catalog.handle({req:{method:"GET",headers:{}},route:"/ark/v1/catalog",json:(_,__,obj)=>result=obj});
  assert.equal(result.games[0].igdbId,99);assert.equal(result.games[0].state,"available");
});

test("Release suffixes peel in layers while subtitles and numbered sequels remain distinct",()=>{
  for(const name of ["resident.evil.4.vrackfix-EMPRESS","Resident_Evil_4.Build.1234-EMPRESS.iso","Resident Evil 4 [MULTI12] [Repack]","Resident.Evil.4.v1.2.3-EMPRESS"]){
    assert.equal(parseTitle(name).key,"resident evil 4",name);
  }
  assert.notEqual(parseTitle("Resident Evil 4 Remake").key,"resident evil 4");
  assert.notEqual(parseTitle("Resident Evil 5").key,"resident evil 4");
  assert.equal(parseTitle("The Empress").key,"the empress");
});
