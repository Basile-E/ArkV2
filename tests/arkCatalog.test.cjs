"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { createServer } = require("../server/server.cjs");
const { downloadPackage, createTransferManager, validFilename } = require("../electron/modules/downloads/ark-catalog.cjs");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const adminToken = "test-admin-token-not-real-000000000000000";
const packageBytes = Buffer.from("synthetic original fixture — no game content");

async function until(fn, timeout = 5000) {
  const end = Date.now() + timeout;
  let result;
  while (Date.now() < end) {
    result = await fn();
    if (result) return result;
    await delay(25);
  }
  throw Error("Timed out waiting for state");
}
async function fixture(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ark-catalog-test-"));
  const gamesDir = path.join(root, "games"), clientDir = path.join(root, "client");
  fs.mkdirSync(gamesDir); fs.mkdirSync(clientDir);
  fs.writeFileSync(path.join(gamesDir, "Original Test.zip"), packageBytes);
  fs.writeFileSync(path.join(root, "private.zip"), "private");
  fs.symlinkSync(path.join(root, "private.zip"), path.join(gamesDir, "escape.zip"));
  const config = { dataDir: path.join(root, "data"), publicDir: path.join(root, "public"), gamesDir, adminToken, allowRegistration: true, ...options };
  let server = createServer(config);
  const start = () => new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const stop = () => new Promise(resolve => server.close(resolve));
  await start();
  t.after(async () => { if (server.listening) await stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const origin = () => "http://127.0.0.1:" + server.address().port;
  const call = async (route, { method = "GET", data, token, headers = {} } = {}) => {
    const response = await fetch(origin() + route, {
      method, headers: { ...headers, ...(token ? { Authorization: "Bearer " + token } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
      body: data ? JSON.stringify(data) : undefined
    });
    const result = response.headers.get("content-type")?.includes("application/json") ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status: response.status, result, headers: response.headers };
  };
  async function register(username) {
    const { result, status } = await call("/ark/v1/register", { method: "POST", data: { username, password: "A-fixture-password-1234" } });
    assert.equal(status, 201); return result.token;
  }
  const restart = async () => { await stop(); server = createServer(config); await start(); };
  return { gamesDir, clientDir, root, call, register, origin, restart };
}

test("private server catalog, real streamed transfer, admin progress and path safety", async t => {
  const f = await fixture(t);
  const { call, register, gamesDir, clientDir } = f;
  fs.writeFileSync(path.join(gamesDir, "catalog.json"), JSON.stringify({ games: [{ id: "fixture", title: "Test game", file: "Original Test.zip", steamAppId: 12345 }] }));
  assert.equal((await call("/ark/v1/catalog")).status, 200);
  assert.equal((await call("/health")).result.catalog, true);
  assert.equal((await call("/admin")).status, 200);
  assert.equal((await call("/ark/v1/admin/catalog")).status, 401);
  const alice = await register("alice"), bob = await register("bob");
  const catalog = await call("/ark/v1/catalog", { token: alice });
  assert.equal(catalog.status, 200);
  assert.deepEqual(catalog.result.games, [{ id: "fixture", title: "Test game", fileName: "Original Test.zip", description: "", platform: null, steamAppId: 12345, bytes: packageBytes.length, state: "available" }]);
  assert.equal((await call("/ark/v1/jobs", { method:"POST", data:{ gameId:"../private" },token:alice })).status, 400);
  const created = await call("/ark/v1/jobs", { method:"POST", data:{ gameId:"fixture" },token:alice });
  assert.equal(created.status, 201);
  const job = created.result.job;
  assert.equal(job.state, "ready");
  assert.equal((await call("/ark/v1/jobs/" + job.id + "/file", { token: bob })).status, 404);
  assert.equal((await call("/ark/v1/jobs/" + job.id, { token: bob })).status, 404);
  const downloaded = await downloadPackage({ origin: f.origin(), job, token: alice, directory: clientDir });
  assert.deepEqual(fs.readFileSync(downloaded), packageBytes);
  await assert.rejects(() => downloadPackage({ origin: f.origin(), job, token: alice, directory: clientDir }), /already exists/);
  const admin = await call("/ark/v1/admin/catalog", { token: adminToken });
  assert.equal(admin.status, 200);
  assert.equal(admin.result.jobs[0].username, "alice");
  assert.equal(admin.result.jobs[0].transferState, "sent");
  assert.equal(admin.result.jobs[0].transferredBytes, packageBytes.length);
  assert.deepEqual((await call("/ark/v1/jobs", { token:bob })).result.jobs, []);
  // Changes to the file invalidate the old request.
  fs.appendFileSync(path.join(gamesDir, "Original Test.zip"), "changed");
  assert.equal((await call("/ark/v1/jobs/" + job.id + "/file", { token: alice })).status, 409);
  await f.restart();
  assert.equal((await call("/ark/v1/jobs", { token: alice })).result.jobs[0].id, job.id);
});

test("on-demand operator-approved acquisition is verified, queued and private", async t => {
  const source = "https://packages.example.invalid/test.zip";
  const fetched = [];
  const f = await fixture(t, { importOrigins: ["https://packages.example.invalid"], fetchImpl: async (url, opts) => {
    fetched.push(url);
    assert.equal(opts.redirect, "error");
    return new Response(packageBytes, { headers: { "content-length": String(packageBytes.length) } });
  } });
  const { call, register, gamesDir } = f;
  fs.writeFileSync(path.join(gamesDir, "catalog.json"), JSON.stringify({ games: [
    { id:"ondemand", title:"On demand", file:"on-demand.zip", source:{ url:source, bytes:packageBytes.length,sha256:sha(packageBytes) } },
    { id:"bad", title:"Wrong checksum", file:"bad.zip", source:{ url:source,bytes:packageBytes.length,sha256:"0".repeat(64) } }
  ] }));
  const token = await register("alice");
  const listed = await call("/ark/v1/catalog", { token });
  assert.deepEqual(listed.result.games.map(g=>g.fileName), ["Original Test.zip"]);
  const resolved = await call("/ark/v1/games/resolve", {method:"POST",data:{title:"On demand"}});
  assert.equal(resolved.result.game.state, "onDemand");
  assert.ok(!JSON.stringify(listed.result).includes(source));
  const requested = await call("/ark/v1/jobs",{method:"POST",data:{gameId:"ondemand",url:"https://attacker.invalid"},token});
  const ready = await until(async () => {
    const { result } = await call("/ark/v1/jobs/" + requested.result.job.id, { token });
    return result.job.state === "ready" && result.job;
  });
  assert.deepEqual(fetched,[source]);
  assert.deepEqual(fs.readFileSync(path.join(gamesDir,"on-demand.zip")), packageBytes);
  assert.deepEqual(fs.readFileSync(await downloadPackage({ origin: f.origin(), job: ready, token, directory:f.clientDir })), packageBytes);
  const bad = await call("/ark/v1/jobs",{method:"POST",data:{gameId:"bad"},token});
  await until(async () => (await call("/ark/v1/jobs/" + bad.result.job.id, { token })).result.job.state === "failed");
  assert.ok(!fs.existsSync(path.join(gamesDir,"bad.zip")));
  await until(() => !fs.readdirSync(gamesDir).some(name => name.endsWith(".part")));
  fs.writeFileSync(path.join(gamesDir,"catalog.json"), JSON.stringify({games:[{id:"bad-source",title:"Blocked",file:"blocked.zip",source:{url:"https://not-allowed.invalid/secret",bytes:1,sha256:"0".repeat(64)}}]}));
  assert.equal((await call("/ark/v1/catalog", { token })).status, 503);
});

test("server queue cancellation and restart preserve requests while removing partial packages", async t => {
  const source = "https://packages.example.invalid/slow.zip";
  let signal;
  const f = await fixture(t, { importOrigins: ["https://packages.example.invalid"], fetchImpl: (url, opts) => {
    signal = opts.signal;
    return new Promise((resolve,reject) => signal.addEventListener("abort", () => reject(new Error("cancelled")), {once:true}));
  } });
  fs.writeFileSync(path.join(f.gamesDir,"catalog.json"), JSON.stringify({games:[{id:"slow",title:"Slow",file:"slow.zip",source:{url:source,bytes:10,sha256:"0".repeat(64)}}]}));
  const token = await f.register("alice");
  const created = await f.call("/ark/v1/jobs",{method:"POST",data:{gameId:"slow"},token});
  await until(() => signal);
  const cancelled = await f.call("/ark/v1/jobs/" + created.result.job.id, { method:"DELETE",token });
  assert.equal(cancelled.result.job.state,"cancelled");
  assert.equal(signal.aborted,true);
  await until(() => !fs.readdirSync(f.gamesDir).some(name=>name.endsWith(".part")));
  await f.restart();
  assert.equal((await f.call("/ark/v1/jobs/" + created.result.job.id,{token})).result.job.state,"cancelled");
});

test("native queue runs in Electron main process without the legacy downloader", async t => {
  const f = await fixture(t);
  const token = await f.register("alice");
  const game = (await f.call("/ark/v1/catalog",{token})).result.games[0];
  const manager = createTransferManager({origin:f.origin(), pollMs:10});
  const item = await manager.add(game.id,token,f.clientDir);
  await until(() => manager.list(token)[0]?.state === "complete");
  assert.deepEqual(fs.readFileSync(manager.completedPath(item.id,token)),packageBytes);
  assert.deepEqual(manager.list("0".repeat(64)),[]);
  assert.equal(manager.completedPath(item.id,"0".repeat(64)),null);
  for(const name of ["../evil.zip","a/b.zip","COM1.zip","fake.txt","a\\evil.zip",".hidden.zip"])
    assert.equal(validFilename(name),false,name);
  assert.equal(validFilename("My Game.zip"),true);
});

test("native transfer rejects corrupt bytes and leaves no final or partial file", async t => {
  const f = await fixture(t);
  const token = "1".repeat(64);
  const job = {id:crypto.randomUUID(),fileName:"Bad.zip",total:packageBytes.length};
  await assert.rejects(() => downloadPackage({origin:f.origin(),job,token,directory:f.clientDir,fetchImpl:async()=>new Response(packageBytes,{headers:{"content-length":String(packageBytes.length),"x-arkv2-sha256":"0".repeat(64)}})}), /integrity/);
  assert.deepEqual(fs.readdirSync(f.clientDir),[]);
});

test("archive range resume keeps verified prefix and publishes the full file",async t=>{
  const f=await fixture(t), token=await f.register("alice");
  const payload=Buffer.alloc(2*1024*1024,57);
  fs.writeFileSync(path.join(f.gamesDir,"Original Test.zip"),payload);
  const game=(await f.call("/ark/v1/catalog",{token})).result.games[0];
  const job=(await f.call("/ark/v1/jobs",{method:"POST",token,data:{gameId:game.id}})).result.job;
  const {downloadResumablePackage}=require("../electron/modules/downloads/ark-catalog.cjs");
  const abort=new AbortController();
  await assert.rejects(downloadResumablePackage({origin:f.origin(),job,token,directory:f.clientDir,signal:abort.signal,onProgress:n=>{if(n>0&&n<payload.length)abort.abort();}}));
  const partial=fs.readdirSync(f.clientDir).find(x=>x.endsWith(".part"));
  assert.ok(partial);const offset=fs.statSync(path.join(f.clientDir,partial)).size;
  assert.ok(offset>0&&offset<payload.length);
  let range;
  const final=await downloadResumablePackage({origin:f.origin(),job,token,directory:f.clientDir,signal:new AbortController().signal,fetchImpl:(url,opts)=>{if(opts.headers.Range)range=opts.headers.Range;return fetch(url,opts);}});
  assert.equal(range,"bytes="+offset+"-");assert.deepEqual(fs.readFileSync(final),payload);
  assert.deepEqual(fs.readdirSync(f.clientDir),["Original Test.zip"]);
});

test("transfer manager pause and resume keep the same queue item and owner",async t=>{
  const token="1".repeat(64), id=crypto.randomUUID();
  const job={id,gameId:"fixture",title:"Fixture",state:"ready",fileName:"fixture.zip",total:100};
  let attempt=0;
  const manager=createTransferManager({origin:"http://localhost",request:async()=>({job}),transfer:async({signal,onProgress})=>{
    if(++attempt===1){onProgress(40,100);await new Promise((resolve,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));}
    onProgress(100,100);return "/tmp/fixture.zip";
  }});
  await manager.add("fixture",token,"/tmp");
  await until(()=>manager.list(token)[0]?.bytes===40);
  await assert.rejects(manager.pause(id,"2".repeat(64)));
  await manager.pause(id,token);
  await until(()=>manager.list(token)[0]?.state==="paused");
  assert.equal(manager.list(token)[0].bytes,40);
  await manager.resume(id,token);
  await until(()=>manager.list(token)[0]?.state==="complete");
  assert.equal(manager.list(token)[0].id,id);assert.equal(attempt,2);
});
