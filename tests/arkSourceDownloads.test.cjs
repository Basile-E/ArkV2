"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto");
const {setTimeout:wait}=require("node:timers/promises");
const {createServer}=require("../server/server.cjs");
const {downloadPackage,createTransferManager}=require("../electron/modules/downloads/ark-catalog.cjs");
test("linked legal HTTPS archives: approval, missing metadata, real client transfer, precise rejection and restart",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"ark-source-downloads-"));
  const upstream="https://packages.example.invalid",admin="test-admin-token-for-archive-approval",guest="guest-"+"a".repeat(64);
  const bytes=Buffer.concat([Buffer.from("504b0506","hex"),Buffer.alloc(18)]);
  const sha=crypto.createHash("sha256").update(bytes).digest("hex");
  let version=1;
  const rows=()=>[
    {title:"Other linked fixture",igdbId:777,uris:[upstream+"/other.zip"]},
    {title:"Free demo",steamAppId:123,uris:["magnet:?xt=fixture"]},
    {title:"Free demo v1.2",uris:[upstream+"/demo-"+version+".zip"]},
    {title:"Original.Fixture.Identifier",uris:[upstream+"/manual.zip"],sha256:sha},
    {title:"Torrent fixture",uris:["magnet:?xt=urn:btih:"+"a".repeat(40)]},
    {title:"Opaque payload",uris:[upstream+"/blob"],bytes:bytes.length,sha256:sha},
    {title:"Opaque missing hash",uris:[upstream+"/opaque.bin"],bytes:bytes.length},
    {title:"Opaque wrong hash",uris:[upstream+"/other.bin"],bytes:bytes.length,sha256:"e".repeat(64)},
    {title:"Verified demo",uris:[upstream+"/verified.zip"],sha256:sha},
    {title:"Broken checksum demo",uris:[upstream+"/wrong.zip"],sha256:"f".repeat(64),bytes:bytes.length},
    {title:"Bad metadata",uris:[upstream+"/bad.zip"],sha256:"not-a-hash"},
    {title:"Untrusted demo",uris:["https://untrusted.invalid/demo.zip"]},
    {title:"Fake archive",uris:[upstream+"/fake.zip"],bytes:bytes.length},
    {title:"No HTTP size",uris:[upstream+"/no-size.zip"]},
    {title:"Unsigned executable",uris:[upstream+"/setup.exe"]}
  ];
  const requests=[];
  const config={dataDir:path.join(root,"data"),publicDir:path.join(root,"public"),gamesDir:path.join(root,"games"),adminToken:admin,importOrigins:[upstream],fetchImpl:async(url,opts)=>{
    assert.equal(opts.redirect,"error");assert.ok(url.startsWith(upstream+"/"));requests.push(url);
    if(url.endsWith("/index"))return Response.json({name:"Authorized demo fixtures",downloads:rows()});
    const body=url.endsWith("/fake.zip")?Buffer.alloc(bytes.length,65):bytes;
    return new Response(body,{headers:{"Content-Type":"application/octet-stream",...(url.endsWith("/no-size.zip")?{}:{"Content-Length":String(body.length)})}});
  }};
  let server;
  async function start(){server=createServer(config);await new Promise(r=>server.listen(0,"127.0.0.1",r));}
  async function stop(){server.closeAllConnections();await new Promise(r=>server.close(r));}
  await start();t.after(async()=>{if(server.listening)await stop();fs.rmSync(root,{recursive:true,force:true});});
  const base=()=>"http://127.0.0.1:"+server.address().port;
  async function call(route,data,token=guest){
    const res=await fetch(base()+route,{method:data?"POST":"GET",headers:{Authorization:"Bearer "+token,...(data?{"Content-Type":"application/json"}:{})},body:data?JSON.stringify(data):undefined});
    return {status:res.status,result:await res.json()};
  }
  async function action(data){const r=await call("/ark/v1/admin/sources",data,admin);assert.equal(r.status,200,JSON.stringify(r.result));return r.result;}
  const resolve=async(title,steamAppId)=>(await call("/ark/v1/games/resolve",{title,steamAppId})).result;
  const inspect=async(title,id=1)=>(await action({op:"linkerDebug",game:{id,title,steamIds:id===1?[123]:[]}})).items;
  const approve=async(item,enabled=true)=>action({op:"sourceApproval",ref:item.ref,fingerprint:item.download.fingerprint,enabled});
  await action({op:"sync",url:upstream+"/index"});
  await action({op:"linkerImport",games:[{id:777,title:"Other linked fixture"},{id:1,title:"Free demo",steamIds:[123]}]});
  assert.deepEqual((await resolve("Torrent fixture")).details,["torrent_import_required"]);
  let diag=await inspect("Free demo");
  let candidate=diag.find(x=>x.title.includes("v1.2"));assert.equal(candidate.download.automatic,true);assert.equal(candidate.importable,true);
  assert(!JSON.stringify(await resolve("Free demo",123)).includes(upstream));
  assert.equal((await call("/ark/v1/admin/sources",{op:"sourceApproval",ref:candidate.ref,fingerprint:candidate.download.fingerprint,enabled:true})).status,401);
  assert.equal((await call("/ark/v1/admin/sources",{op:"sourceApproval",ref:candidate.ref,fingerprint:"wrong",enabled:true},admin)).status,400);
  assert.equal((await inspect("Untrusted demo",2))[0].download.reason,"origin_not_allowed");
  assert.equal((await inspect("Bad metadata",3))[0].download.reason,"invalid_hash");
  assert.equal((await inspect("Unsigned executable",4))[0].download.reason,"unsupported_unsigned_format");
  assert(!JSON.stringify(diag).includes(upstream+"/"));
  assert.equal((await resolve("Other linked fixture")).game.state,"onDemand");
  assert.equal((await inspect("Fake archive",5))[0].download.approved,false);
  assert.equal((await resolve("Free demo",123)).game.state,"onDemand");
  await stop();
  const db=new (require("node:sqlite").DatabaseSync)(path.join(config.dataDir,"arkv2.sqlite"));
  const old=JSON.parse(db.prepare("SELECT snapshot FROM ark_sources").get().snapshot);
  const stale=old.games.find(g=>g.title.includes("v1.2"));
  delete stale.candidate;
  stale.unavailableReason="no_authorized_archive";
  db.prepare("UPDATE ark_sources SET snapshot=?").run(JSON.stringify(old));
  db.close();
  await start();
  for(let i=0;i<100&&!(await resolve("Free demo",123)).game;i++)await wait(15);
  assert.equal((await resolve("Free demo",123)).game.state,"onDemand");
  assert.equal(requests.filter(u=>u.endsWith("/index")).length,2);
  async function jobFor(title,steam){
    const game=(await resolve(title,steam)).game;assert(game,title);
    const created=await call("/ark/v1/jobs",{gameId:game.id});assert.equal(created.status,201);
    for(let i=0;i<200;i++){const {result}=await call("/ark/v1/jobs/"+created.result.job.id);if(["ready","failed"].includes(result.job.state))return result.job;await wait(15);}
    throw Error("Transfer timed out");
  }
  // Exact manual source-title association, despite an unrelated canonical title.
  const canonical={id:99,title:"Catalog authorized fixture",steamIds:[]};
  const item=(await action({op:"linkerDebug",game:canonical,query:"Original.Fixture.Identifier"})).items[0];
  assert(item);await action({op:"linkerDebug",action:"assign",game:canonical,ref:item.ref,expectedId:null});
  const matched=await resolve("Original Fixture Identifier");
  assert(matched.game,JSON.stringify(matched));assert.equal(matched.game.igdbId,99);assert.equal(matched.game.state,"onDemand");
  assert.equal((await resolve("Catalog authorized fixture")).game.id,matched.game.id);
  // One native client action prepares the remote archive, then transfers it.
  const nativeDir=path.join(root,"native-client");fs.mkdirSync(nativeDir);
  const manager=createTransferManager({origin:base(),pollMs:10});
  const transfer=await manager.add(matched.game.id,guest,nativeDir);
  let completed;
  for(let i=0;i<200;i++){
    completed=manager.list(guest).find(x=>x.id===transfer.id);
    if(["complete","failed"].includes(completed.state))break;
    await wait(15);
  }
  assert.equal(completed.state,"complete",JSON.stringify(completed));
  assert.deepEqual(fs.readFileSync(manager.completedPath(transfer.id,guest)),bytes);
  let job=await jobFor("Free demo",123);assert.equal(job.state,"ready");
  const client=path.join(root,"client");fs.mkdirSync(client);
  const downloaded=await downloadPackage({origin:base(),job,token:guest,directory:client});
  assert.deepEqual(fs.readFileSync(downloaded),bytes);
  const head=await fetch(base()+"/ark/v1/jobs/"+job.id+"/file",{method:"HEAD",headers:{Authorization:"Bearer "+guest}});assert.equal(head.headers.get("X-ArkV2-SHA256"),sha);
  const raw=await jobFor("Opaque payload");
  assert.equal(raw.state,"ready");
  assert.match(raw.fileName,/\.arkdata$/);
  assert.deepEqual(fs.readFileSync(await downloadPackage({origin:base(),job:raw,token:guest,directory:client})),bytes);
  assert.equal((await resolve("Opaque missing hash")).game,null);
  assert.equal((await jobFor("Opaque wrong hash")).state,"failed");
  assert.equal((await jobFor("Verified demo")).state,"ready");
  assert.equal((await jobFor("Broken checksum demo")).state,"failed");
  for(const [title,id] of [["Fake archive",5],["No HTTP size",6]]){await approve((await inspect(title,id))[0]);assert.equal((await jobFor(title)).state,"failed");}
  version=2;await action({op:"sync",url:upstream+"/index"});
  candidate=(await inspect("Free demo")).find(x=>x.title.includes("v1.2"));
  assert.equal(candidate.download.automatic,true);
  assert.equal(candidate.download.approved,false);
  assert(requests.every(x=>x.startsWith(upstream+"/")));
});


test("subscribed library index can supply linked archives only from allowed file origins",async t=>{
  const db=new (require("node:sqlite").DatabaseSync)(":memory:");
  const controller=new AbortController();
  t.after(()=>{controller.abort();db.close();});
  const host="https://files.invalid",url="https://index.invalid/index";
  const config={db,signal:controller.signal,busy:()=>false,isPackage:require("../server/catalog.cjs").isPackage,
    allowOrigins:new Set([host,new URL(url).origin]),fetchImpl:async()=>Response.json({name:"Fixtures",downloads:[
      {title:"Linked demo",uris:[{uri:host+"/demo.zip"}]},
      {title:"Other origin",uri:"https://other.invalid/demo.zip"},
      {title:"Magnet demo",magnet:"magnet:?xt=urn:btih:"+"a".repeat(40)}
    ]})};
  const {createSources}=require("../server/sources.cjs");
  await createSources(config).action({op:"sync",url});
  const data=JSON.parse(db.prepare("SELECT snapshot FROM ark_sources").get().snapshot);
  data.library=true;
  db.prepare("UPDATE ark_sources SET snapshot=?").run(JSON.stringify(data));
  config.allowOrigins.delete(new URL(url).origin);
  const sources=createSources(config);
  const [demo,other,magnet]=sources.references();
  assert.equal(demo.source,null);
  assert.equal(sources.linkedArchive(demo).source.url,host+"/demo.zip");
  assert.equal(sources.linkedArchive(other).download.reason,"origin_not_allowed");
  assert.equal(sources.linkedArchive(magnet).download.reason,"torrent_import_required");
});
