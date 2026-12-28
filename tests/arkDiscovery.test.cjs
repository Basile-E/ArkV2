"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createServer } = require("../server/server.cjs");
const { downloadPackage } = require("../electron/modules/downloads/ark-catalog.cjs");
const { setTimeout: delay } = require("node:timers/promises");
const { gunzipSync } = require("node:zlib");
test("multi-root discovery and anonymous transfers are independent of account access", async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"ark-discover-"));
  const primary=path.join(root,"games"), extra=path.join(root,"extra"), dataDir=path.join(root,"data"), publicDir=path.join(root,"public");
  fs.mkdirSync(primary); fs.mkdirSync(extra);
  fs.writeFileSync(path.join(primary,"Same.zip"),"primary");
  fs.writeFileSync(path.join(extra,"Same.zip"),"other");
  const game=path.join(extra,"Original Game"); fs.mkdirSync(game);
  fs.writeFileSync(path.join(game,"OriginalGame.exe"),"synthetic executable fixture");
  fs.writeFileSync(path.join(game,"game-data.txt"),"original test data");
  fs.mkdirSync(path.join(game,"_CommonRedist")); fs.writeFileSync(path.join(game,"_CommonRedist","setup.exe"),"helper");
  fs.symlinkSync(path.join(primary,"Same.zip"),path.join(extra,"escape.zip"));
  const dest=path.join(root,"dest");fs.mkdirSync(dest);
  const adminToken="test-admin-token-not-real-000000000000000";
  const server=createServer({dataDir,publicDir,gamesDir:primary,additionalGamesDirs:[extra],adminToken});
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(root,{recursive:true,force:true})});
  const origin="http://127.0.0.1:"+server.address().port;
  const guest="guest-"+"a".repeat(64), other="guest-"+"b".repeat(64);
  async function call(route, token, method="GET", data) {
    const response=await fetch(origin+route,{method,headers:{...(token?{Authorization:"Bearer "+token}:{}),...(data?{"Content-Type":"application/json"}:{})},body:data?JSON.stringify(data):undefined});
    return {status:response.status, result:await response.json()};
  }
  const catalog=await call("/ark/v1/catalog");
  assert.equal(catalog.status,200);
  assert.equal(catalog.result.games.length,3);
  assert.equal(new Set(catalog.result.games.map(g=>g.id)).size,3);
  assert.equal((await call("/ark/v1/admin/catalog",guest)).status,401);
  assert.equal((await call("/ark/v1/snapshot",guest)).status,401);
  const folder=catalog.result.games.find(g=>g.title==="Original Game");
  assert.equal(folder.state,"onDemand");
  let job=(await call("/ark/v1/jobs",guest,"POST",{gameId:folder.id})).result.job;
  assert.deepEqual(await call("/ark/v1/jobs"), {status:200,result:{jobs:[]}});
  assert.equal((await call("/ark/v1/jobs/"+job.id,other)).status,404);
  for(let i=0;i<100 && ["queued","preparing"].includes(job.state);i++){await delay(50);job=(await call("/ark/v1/jobs/"+job.id,guest)).result.job;}
  assert.equal(job.state,"ready",JSON.stringify(job));
  const file=await downloadPackage({origin,job,token:guest,directory:dest});
  const tar=gunzipSync(fs.readFileSync(file));
  assert.ok(tar.includes(Buffer.from("Original Game/game-data.txt")));
  assert.ok(tar.includes(Buffer.from("original test data")));
  assert.equal((await call("/ark/v1/jobs",other)).result.jobs.length,0);

  const live=path.join(root,"live");
  const unity=path.join(live,"Collection","Alpha");
  fs.mkdirSync(path.join(unity,"Player_Data"),{recursive:true});
  for (const f of ["Player.exe","other.exe","UnityCrashHandler64.exe"]) fs.writeFileSync(path.join(unity,f),"fixture");
  fs.writeFileSync(path.join(unity,"steam_appid.txt"),"12345");
  const unreal=path.join(live,"Collection","Beta","Project","Binaries","Win64");
  fs.mkdirSync(unreal,{recursive:true});
  fs.writeFileSync(path.join(unreal,"Project-Win64-Shipping.exe"),"fixture");
  assert.equal(await server.addGamesRoot(live),2);
  const updated=(await call("/ark/v1/catalog")).result.games;
  const alpha=updated.find(g=>g.title==="Alpha");
  assert.equal(alpha.steamAppId,12345);
  assert.ok(updated.some(g=>g.title==="Beta"));
  const prep="/ark/v1/admin/prepare";
  assert.equal((await call(prep,guest,"POST",{gameId:alpha.id})).status,401);
  const response=await call(prep,adminToken,"POST",{gameId:alpha.id});
  assert.equal(response.status,202);
  for(let i=0;i<100;i++){
    const games=(await call("/ark/v1/catalog")).result.games;
    if(games.find(g=>g.id===alpha.id).state==="available")break;
    await delay(50);
  }
  assert.equal((await call("/ark/v1/catalog")).result.games.find(g=>g.id===alpha.id).state,"available");
  assert.equal((await call("/ark/v1/jobs",other)).result.jobs.length,0);
  assert.equal((await call("/health")).status,200);
});
