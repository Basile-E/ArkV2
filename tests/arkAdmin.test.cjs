"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { createServer } = require("../server/server.cjs");

const adminToken = "fixture-admin-token-with-no-real-credentials";
const content = Buffer.from("synthetic original archive fixture");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
async function setup(t, overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"ark-admin-"));
  const gamesDir = path.join(root,"games");
  const config = { dataDir:path.join(root,"data"),publicDir:path.join(root,"public"),gamesDir,
    adminToken,allowRegistration:true,releaseTag:"v0.1.0-test",...overrides };
  let server = createServer(config);
  const start = () => new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const stop = () => new Promise(resolve => server.close(resolve));
  await start();
  t.after(async () => { if (server.listening) await stop(); fs.rmSync(root,{recursive:true,force:true}); });
  const call = async (route, { method="GET", token=adminToken, data, binary } = {}) => {
    const headers = token ? { Authorization:"Bearer "+token } : {};
    if (binary !== undefined) headers["Content-Type"]="application/octet-stream";
    else if (data !== undefined) headers["Content-Type"]="application/json";
    const response = await fetch("http://127.0.0.1:"+server.address().port+route,{
      method,headers,body:binary !== undefined ? binary : data === undefined ? undefined : JSON.stringify(data)
    });
    const result = response.headers.get("content-type")?.includes("application/json") ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status:response.status, result };
  };
  const upload = (name, token=adminToken, bytes=content) => call("/ark/v1/admin/files/"+encodeURIComponent(name), { method:"PUT",token,binary:bytes });
  const create = data => call("/ark/v1/admin/games",{method:"POST",data});
  const edit = (id,data) => call("/ark/v1/admin/games/"+id,{method:"PUT",data});
  const detail = id => call("/ark/v1/admin/games/"+id);
  const restart = async () => { await stop(); server=createServer(config); await start(); };
  const account = async () => (await call("/ark/v1/register",{token:null,method:"POST",data:{username:"testuser",password:"original-fixture-password"}})).result.token;
  return { root,gamesDir,call,upload,create,edit,detail,restart,account };
}
test("admin uploads, adopts and modifies a game; catalog persists and archives never overwrite", async t => {
  const f=await setup(t);
  const user=await f.account();
  assert.equal((await f.upload("Fixture.zip",user)).status,401);
  assert.equal((await f.upload("Fixture.zip",null)).status,401);
  assert.equal((await f.upload("../outside.zip")).status,400);
  assert.equal((await f.upload("catalog.json")).status,400);
  assert.equal((await f.upload("fixture.zip")).status,201);
  assert.deepEqual(fs.readFileSync(path.join(f.gamesDir,"fixture.zip")),content);
  assert.equal((await f.upload("fixture.zip",adminToken,Buffer.from("other"))).status,409);
  assert.equal((await f.upload("FIXTURE.zip")).status,409);
  assert.deepEqual(fs.readFileSync(path.join(f.gamesDir,"fixture.zip")),content);
  const before=(await f.call("/ark/v1/catalog",{token:user})).result.games[0];
  const data={title:"Mon jeu",fileName:"fixture.zip",platform:"Windows",description:"Description personnelle",steamAppId:12345};
  const added=await f.create(data);
  assert.equal(added.status,201);
  assert.equal(added.result.game.id,before.id,"Existing automatic ID remains stable");
  const id=before.id;
  assert.equal((await f.call("/ark/v1/admin/games/"+id,{token:user})).status,401);
  const current=(await f.detail(id)).result.game;
  assert.equal(current.title,"Mon jeu");
  assert.equal(current.steamAppId,12345);
  assert.equal((await f.edit(id,{...data,title:"Version modifiée",revision:current.revision})).status,200);
  assert.equal((await f.edit(id,{...data,title:"Ancien formulaire",revision:current.revision})).status,409);
  assert.equal((await f.create(data)).status,409);
  assert.equal((await f.create({...data,fileName:"not-there.zip"})).status,400);
  await f.restart();
  const after=(await f.call("/ark/v1/catalog",{token:user})).result.games;
  assert.equal(after.length,1);
  assert.equal(after[0].title,"Version modifiée");
  assert.equal(after[0].id,id);
  assert.equal("source" in after[0],false);
  assert.equal((await f.upload("version2.zip")).status,201);
  const revision=(await f.detail(id)).result.game.revision;
  assert.equal((await f.edit(id,{...data,title:"Version 2",fileName:"version2.zip",revision})).status,200);
  assert.deepEqual(fs.readFileSync(path.join(f.gamesDir,"fixture.zip")),content,"Old archives are kept");
  assert.equal((await f.detail(id)).result.game.fileName,"version2.zip");
  assert.ok(!fs.readdirSync(f.gamesDir).some(name=>name.endsWith(".part")||name.endsWith(".tmp")));
});

test("authorized remote source metadata, checksum on upload, active job safety and account controls", async t => {
  let registration=true;
  const f=await setup(t,{importOrigins:["https://packages.example.invalid"],updateRegistration:enabled=>{registration=enabled;},
    fetchImpl: (_url,{signal}) => new Promise((resolve,reject)=>signal.addEventListener("abort",()=>reject(Error("cancelled")),{once:true}))});
  const token=await f.account();
  const source={url:"https://packages.example.invalid/file.zip",bytes:content.length,sha256:sha(content)};
  assert.equal((await f.create({title:"Invalid",fileName:"bad.zip",source:{...source,url:"https://unapproved.invalid/file.zip"}})).status,400);
  const good=await f.create({title:"On demand",fileName:"reserved.zip",source});
  assert.equal(good.status,201);
  assert.equal(good.result.game.state,"onDemand");
  assert.equal((await f.upload("reserved.zip",adminToken,Buffer.alloc(content.length,0))).status,409);
  assert.ok(!fs.existsSync(path.join(f.gamesDir,"reserved.zip")));
  const job=await f.call("/ark/v1/jobs",{method:"POST",token,data:{gameId:good.result.game.id}});
  assert.equal(job.status,201);
  const game=(await f.detail(good.result.game.id)).result.game;
  assert.equal((await f.edit(game.id,{title:"Changed",fileName:"other.zip",source,revision:game.revision})).status,409);
  assert.equal((await f.call("/ark/v1/admin/jobs/"+job.result.job.id,{method:"DELETE"})).status,200);
  await delay(50);
  assert.equal((await f.upload("reserved.zip")).status,201);
  assert.equal((await f.detail(game.id)).result.game.state,"available");
  assert.equal((await f.call("/ark/v1/admin/settings",{token})).status,401);
  const settings=await f.call("/ark/v1/admin/settings",{method:"PUT",data:{registrationEnabled:false}});
  assert.equal(settings.status,200); assert.equal(registration,false);
  assert.equal((await f.call("/health",{token:null})).result.registrationEnabled,false);
  assert.equal((await f.call("/health",{token:null})).result.releaseTag,"v0.1.0-test");
  assert.equal((await f.call("/ark/v1/register",{token:null,method:"POST",data:{username:"newuser",password:"original-fixture-password"}})).status,403);
});

test("admin can edit an existing operator manifest without destroying extra fields", async t => {
  const f=await setup(t);
  fs.writeFileSync(path.join(f.gamesDir,"fixture.zip"),content);
  const manifest=path.join(f.gamesDir,"catalog.json");
  fs.writeFileSync(manifest,JSON.stringify({operatorNote:"keep",games:[{id:"fixture",title:"Old",file:"fixture.zip",customAttribute:"keep"}]}));
  const current=(await f.detail("fixture")).result.game;
  assert.equal((await f.edit("fixture",{revision:current.revision,title:"New",fileName:"fixture.zip",description:"Edited"})).status,200);
  const changed=JSON.parse(fs.readFileSync(manifest,"utf8"));
  assert.equal(changed.operatorNote,"keep"); assert.equal(changed.games[0].customAttribute,"keep");
});
