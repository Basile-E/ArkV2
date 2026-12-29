"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto");
const {DatabaseSync}=require("node:sqlite");
const {createTorrentManager}=require("../server/torrent.cjs");
test("operator-approved torrent is isolated, paused, verified before publication; secrets never returned",async t=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"ark-torrent-"))),db=new DatabaseSync(":memory:");
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  const data=Buffer.from("A legally distributed synthetic archive fixture"),sha=crypto.createHash("sha256").update(data).digest("hex");
  let info,location,remembered,automatic=false;const hash="a".repeat(40);
  const options={db,root,isPackage:n=>typeof n==="string"&&/^[\w-]+\.zip$/.test(n),remember:(g,h,i)=>remembered={g,h,i},
    env:{ARKV2_QBIT_PORT:"8080",ARKV2_QBIT_USERNAME:"fixture",ARKV2_QBIT_PASSWORD:"secret"},
    fetchImpl:async(url,opt)=>{
      assert(url.startsWith("http://127.0.0.1:8080/api/v2/"));assert.equal(opt.redirect,"error");
      const route=new URL(url).pathname.split("/api/v2/")[1];
      if(route==="auth/login")return new Response("Ok.",{headers:{"set-cookie":"SID=fixture; HttpOnly"}});
      assert.equal(opt.headers.Cookie,"SID=fixture");
      if(route==="app/version")return new Response("v5.1.0");
      if(route==="auth/logout")return new Response("");
      if(route==="torrents/add"){assert.equal(opt.body.get("stopped"),automatic?"false":"true");location=opt.body.get("savepath");info={hash,tags:opt.body.get("tags"),total_size:data.length,progress:0,amount_left:data.length,state:"stoppedDL"};return new Response("Ok.");}
      if(route==="torrents/info")return Response.json(info?[info]:[]);
      if(route==="torrents/start"){info.state="downloading";return new Response("");}
      if(route==="torrents/stop"){info.state="stoppedDL";return new Response("");}
      if(route==="torrents/files")return Response.json([{name:"payload.zip",size:data.length,progress:1}]);
      throw Error("unexpected");
    }};
  const manager=createTorrentManager(options),payload={op:"add",title:"Free original fixture",file:"approved.zip",bytes:data.length,sha256:sha,magnet:"magnet:?xt=urn:btih:"+hash,authorized:true};
  assert.deepEqual(await createTorrentManager({...options,env:{}}).act({op:"list"}),{enabled:false,jobs:[]});
  await assert.rejects(manager.act({...payload,authorized:false}),{status:400});
  await assert.rejects(manager.act({...payload,magnet:"https://bad.invalid"}),{status:400});
  assert.equal(await manager.health(),"connected");
  const {id}=await manager.act(payload);
  assert.equal(location,path.join(root,".ark-torrents",id));
  await manager.act({op:"resume",id});assert.equal(info.state,"downloading");
  await manager.act({op:"pause",id});assert.equal(info.state,"stoppedDL");
  await assert.rejects(manager.act({op:"publish",id}),{status:409});
  info.progress=1;info.amount_left=0;fs.writeFileSync(path.join(location,"payload.zip"),Buffer.alloc(data.length));
  await assert.rejects(manager.act({op:"publish",id}),{status:409});
  assert(!fs.existsSync(path.join(root,"approved.zip")));
  fs.writeFileSync(path.join(location,"payload.zip"),data);
  await createTorrentManager(options).act({op:"publish",id});
  assert.equal(remembered.h,sha);assert.deepEqual(fs.readFileSync(path.join(root,"approved.zip")),data);
  const state=await manager.act({op:"list"});assert.equal(state.jobs[0].state,"published");assert(!JSON.stringify(state).includes("secret"));
  automatic=true;
  await manager.act({...payload,file:"automatic.zip",autoVerified:true});
  await manager.advance();
  assert(!fs.existsSync(path.join(root,"automatic.zip")));
  fs.writeFileSync(path.join(location,"payload.zip"),data);
  info.progress=1;info.amount_left=0;
  await manager.advance();
  assert.deepEqual(fs.readFileSync(path.join(root,"automatic.zip")),data);
  automatic=false;
  const file=Buffer.from("d4:infodee").toString("base64");
  await manager.act({...payload,file:"file.zip",magnet:undefined,torrent:file});
});

test("feed magnet identities and portable paths are bounded before downloading",()=>{
  const {btih,checkFiles}=require("../server/magnet.cjs");
  assert.equal(btih("magnet:?xt=urn:btih:"+"A".repeat(32)),"0".repeat(40));
  assert.equal(btih("magnet:?xt=urn%3Abtih%3A"+"F".repeat(40)),"f".repeat(40));
  assert.equal(btih("magnet:?xt=urn:btih:short"),undefined);
  for(const name of ["../evil","dir/../evil","/root","C:/temp","aux.dat","file:stream","a\\b","a//b","x."]){
    assert.throws(()=>checkFiles([{name,size:1}],1));
  }
  assert.throws(()=>checkFiles([{name:"a",size:1},{name:"A",size:1}],2));
  assert.throws(()=>checkFiles([{name:"a",size:2}],1));
  assert.throws(()=>checkFiles([{name:"a",size:1024**4+1}],1024**4+1));
});
