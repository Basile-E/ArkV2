"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {createLinker}=require("../server/linker.cjs");
const {createIgdbIndexer}=require("../server/igdb-indexer.cjs");
const titleKey=s=>String(s||"").trim().toLowerCase();
const ref=n=>String(n).padStart(32,"0");
test("persistent incremental queue, grouped references, ambiguity, manual links and JSON restoration",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ark-index-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let refs=[{ref:ref(1),title:"One"},{ref:ref(2),title:"One"},{ref:ref(3),title:"Two"},{ref:ref(4),title:"Missing"}];
  const calls=[];
  const igdb={status:()=>({configured:true}),lookup:async row=>{calls.push(row.title);return {games:row.title==="One"?[{id:1,name:"One"}]:row.title==="Two"?[{id:2,name:"Two"},{id:3,name:"Two"}]:[]};}};
  function open(file){
    const db=new DatabaseSync(path.join(dir,file));
    let index;
    const linker=createLinker({db,titleKey,outcomeFor:r=>index?.outcome(r)});
    index=createIgdbIndexer({db,igdb,linker,titleKey,getRefs:()=>refs,onChange:()=>{},signal:new AbortController().signal,autoSchedule:false});
    return {db,linker,index,close:()=>{index.close();db.close();}};
  }
  let a=open("main.sqlite");
  assert.equal(a.index.start().pending,4);
  await a.index.tick();assert.equal(a.index.status().linked,2);
  assert.equal(a.index.pause().enabled,false);a.close();
  a=open("main.sqlite");assert.equal(a.index.status().phase,"paused");await a.index.tick();assert.deepEqual(calls,["One"]);
  a.index.start();await a.index.tick();a.close();
  a=open("main.sqlite");assert.equal(a.index.status().enabled,true);await a.index.tick();
  assert.deepEqual(calls,["One","Two","Missing"]);assert.equal(a.index.status().phase,"complete");
  assert.equal(a.index.status().ambiguous,1);assert.equal(a.index.status().unmatched,1);
  assert.equal(a.linker.rebuild(refs).size,2);assert.equal(a.index.review().total,2);
  a.linker.manual(ref(3),3,refs);assert.equal(a.index.review().total,1);
  assert.equal(a.linker.rebuild(refs).get(ref(3)).id,3);
  refs=[...refs,{ref:ref(5),title:"One"},{ref:ref(6),title:"New"}];assert.equal(a.index.status().pending,1);
  await a.index.tick();assert.deepEqual(calls,["One","Two","Missing","New"]);
  const backup={games:a.linker.exportGames(),links:a.linker.exportLinks(),results:a.index.exportResults()};a.close();
  a=open("restore.sqlite");a.linker.importGames(backup.games);a.index.importResults(backup.results);a.linker.importLinks(backup.links);
  assert.equal(a.index.status().processed,6);assert.equal(a.linker.rebuild(refs).get(ref(3)).id,3);
  a.index.retry();assert.equal(a.index.status().pending,2);assert.equal(a.index.status().linked,4);a.close();
});
test("transient error persists backoff without marking the reference processed",async()=>{
  const db=new DatabaseSync(":memory:");const linker=createLinker({db,titleKey});
  let calls=0;const refs=[{ref:ref(1),title:"One"}];
  const index=createIgdbIndexer({db,linker,titleKey,getRefs:()=>refs,onChange:()=>{},signal:new AbortController().signal,autoSchedule:false,igdb:{status:()=>({configured:true}),lookup:async()=>{calls++;throw Object.assign(Error("sensitive"),{retryAfterMs:60000});}}});
  index.start();await index.tick();assert.equal(index.status().phase,"retrying");assert.equal(index.status().pending,1);assert.ok(index.status().retryAt>Date.now()+59000);assert.doesNotMatch(index.status().error,/sensitive/);
  await index.tick();assert.equal(calls,1);index.close();db.close();
});
