"use strict";
// Bridge for administrator imports and linked catalog jobs to a dedicated local qBittorrent 5 instance.
const fs=require("node:fs"), fsp=fs.promises, path=require("node:path"), crypto=require("node:crypto");
const {pipeline}=require("node:stream/promises");
const {Transform}=require("node:stream");
const fail=(status,message)=>Object.assign(Error(message),{status});
const MAX=1024**4;
function createTorrentManager({db,root,isPackage,remember,signal,canPublish=()=>true,env=process.env,fetchImpl=globalThis.fetch}){
  const port=Number(env.ARKV2_QBIT_PORT||0), username=env.ARKV2_QBIT_USERNAME, password=env.ARKV2_QBIT_PASSWORD;
  const enabled=Number.isInteger(port)&&port>0&&port<=65535&&!!username&&!!password;
  const base="http://127.0.0.1:"+port, staging=path.join(root,".ark-torrents");
  db.exec("CREATE TABLE IF NOT EXISTS ark_torrents(id TEXT PRIMARY KEY,title TEXT NOT NULL,file TEXT NOT NULL,bytes INTEGER NOT NULL,sha TEXT NOT NULL,state TEXT NOT NULL)");
  let busy=false;
  // Only new jobs expressly submitted by the operator are eligible.
  db.exec("CREATE TABLE IF NOT EXISTS ark_auto_verified(id TEXT PRIMARY KEY)");
  async function advance(){
    if(busy||signal?.aborted)return;
    const pending=db.prepare("SELECT t.id FROM ark_torrents t JOIN ark_auto_verified a ON a.id=t.id WHERE t.state='queued' AND t.bytes>0 AND length(t.sha)=64 LIMIT 10").all();
    if(!pending.length)return;
    const {jobs}=await act({op:"list"});
    for(const {id} of pending){
      if(signal?.aborted||busy)return;
      const job=jobs.find(j=>j.id===id);
      if(job?.progress!==1||job.state==="size_mismatch")continue;
      try{await act({op:"publish",id});}
      catch(e){
        if(!signal?.aborted&&e.status===409)db.prepare("DELETE FROM ark_auto_verified WHERE id=?").run(id);
      }
    }
  }
  if(enabled&&signal){
    const timer=setInterval(()=>advance().catch(()=>{}),5000);
    timer.unref();
    signal.addEventListener("abort",()=>clearInterval(timer),{once:true});
  }
  async function api(endpoint,form,cookie){
    const headers={Referer:base+"/",Origin:base,...(cookie?{Cookie:cookie}:{})};
    let response;
    try{response=await fetchImpl(base+"/api/v2/"+endpoint,{method:form?"POST":"GET",headers,body:form,redirect:"error",signal:AbortSignal.timeout(8000)});}
    catch{throw fail(502,"qBittorrent local indisponible.");}
    if(!response.ok)throw fail(502,"qBittorrent a refusé la demande.");
    return response;
  }
  async function login(){
    if(!enabled)throw fail(503,"Configure qBittorrent local dans les variables ARKV2_QBIT_*.");
    const r=await api("auth/login",new URLSearchParams({username,password}));
    const cookie=r.headers.get("set-cookie")?.match(/(?:^|,\s*)(SID=[^;,\s]+)/)?.[1];
    if(!cookie||await r.text()!=="Ok.")throw fail(502,"Authentification qBittorrent refusée.");
    return cookie;
  }
  function dirFor(id){
    if(!/^[a-f0-9-]{36}$/.test(id))throw fail(400,"Identifiant invalide.");
    const dir=path.join(staging,id);
    for(const p of [staging,dir]){
      const st=fs.lstatSync(p);if(!st.isDirectory()||st.isSymbolicLink()||path.relative(p,fs.realpathSync(p))!=="")throw fail(409,"Dossier de torrent non sûr.");
    }
    return dir;
  }
  function rows(){return db.prepare("SELECT * FROM ark_torrents ORDER BY rowid DESC LIMIT 100").all();}
  function view(row,info){
    return {id:row.id,title:row.title,file:row.file,bytes:row.bytes,state:row.state==="published"?"published":info?.state||row.state,
      progress:row.state==="published"?1:Math.max(0,Math.min(1,Number(info?.progress)||0)),speed:Math.max(0,Number(info?.dlspeed)||0)};
  }
  async function infoFor(row,cookie){
    const list=await (await api("torrents/info?tag="+encodeURIComponent("ark-"+row.id),null,cookie)).json();
    if(!Array.isArray(list)||list.length>1)throw fail(409,"Torrent ambigu.");
    const info=list[0];if(!info)return null;
    if(!/^[a-f0-9]{40,64}$/i.test(info.hash)||!String(info.tags||"").split(",").map(x=>x.trim()).includes("ark-"+row.id))throw fail(409,"Torrent non reconnu.");
    return info;
  }
  async function control(row,info,op,cookie){
    if(!info)throw fail(409,"Torrent absent de qBittorrent.");
    await api("torrents/"+op,new URLSearchParams({hashes:info.hash}),cookie);
  }
  let lastCheck=0,status="unavailable",checking;
  async function health(){
    if(!enabled)return "disabled";
    if(checking)return checking;
    if(Date.now()-lastCheck<30000)return status;
    checking=(async()=>{
      try{
        const cookie=await login();
        try{
          const version=await (await api("app/version",null,cookie)).text();
          status=/^v?5[.]/.test(version)?"connected":"incompatible";
        }finally{await api("auth/logout",new URLSearchParams(),cookie).catch(()=>{});}
      }catch{status="unavailable";}
      finally{lastCheck=Date.now();checking=null;}
      return status;
    })();
    return checking;
  }
  const active=new Map();
  async function prepareMagnet({id,entry,temp,abort,progress}){
    const {checkFiles,pack}=require("./magnet.cjs");
    const {btih,expectedBytes,sha256}=entry.source;
    if(!enabled||!/^[a-f0-9]{40}$/.test(btih))throw fail(503,"Configure qBittorrent 5 sur le serveur.");
    const cookie=await login();
    const row={id,title:entry.title,file:entry.file,state:"queued",bytes:0};
    const wait=()=>require("node:timers/promises").setTimeout(1500,undefined,{signal:abort});
    let owned=false,dir;
    try{
      fs.mkdirSync(staging,{recursive:true,mode:0o700});
      if(path.relative(staging,fs.realpathSync(staging))!==""||fs.lstatSync(staging).isSymbolicLink())throw fail(409,"Dossier de torrent non sûr.");
      fs.mkdirSync(path.join(staging,id),{recursive:true,mode:0o700});
      dir=dirFor(id);
      const get=async()=>{
        const info=await infoFor(row,cookie);
        if(info&&(info.hash.toLowerCase()!==btih||!info.save_path||path.relative(dir,info.save_path)!==""))throw fail(409,"Torrent hors du dossier réservé.");
        if(info)owned=true;
        return info;
      };
      let info=await get();
      abort.throwIfAborted();
      if(!info){
        const form=new FormData();
        for(const [key,value] of Object.entries({urls:"magnet:?xt=urn:btih:"+btih,savepath:dir,tags:"ark-"+id,
          autoTMM:"false",contentLayout:"NoSubfolder",stopped:"false",stopCondition:"MetadataReceived"}))form.set(key,value);
        const response=await api("torrents/add",form,cookie);
        if((await response.text()).trim()!=="Ok.")throw fail(409,"Magnet refusé par qBittorrent.");
      }
      active.set(id,row);
      let files,missing=0;
      for(;;){
        info=await get();
        abort.throwIfAborted();
        if(!info){
          if(++missing>12)throw fail(409,"Magnet absent ou déjà présent dans qBittorrent.");
          await wait();continue;
        }
        missing=0;row.info=info;
        if(["error","missingFiles"].includes(info.state))throw fail(409,"qBittorrent signale une erreur de stockage.");
        const size=Number(info.total_size);
        if(size>0&&!files&&!/metaDL/i.test(info.state)){
          if(size>MAX||expectedBytes&&size!==expectedBytes)throw fail(409,"Taille du torrent non conforme.");
          files=await (await api("torrents/files?hash="+btih,null,cookie)).json();
          checkFiles(files,size);
          if(sha256&&files.length!==1)throw fail(409,"Empreinte individuelle fournie pour plusieurs fichiers.");
          row.bytes=size;
          if(info.state==="stoppedDL"&&!row.paused)await control(row,info,"start",cookie);
        }
        if(files){
          if(size!==row.bytes)throw fail(409,"Taille du torrent modifiée.");
          progress(Math.floor(size*Math.min(1,Math.max(0,Number(info.progress)||0))),size);
          if(info.progress===1&&info.amount_left===0&&!/checking|moving/i.test(info.state))break;
        }
        await wait();
      }
      await control(row,info,"stop",cookie);
      const done=await (await api("torrents/files?hash="+btih,null,cookie)).json();
      checkFiles(done,row.bytes);
      if(done.length!==files.length||done.some((f,i)=>f.progress!==1||files[i].name!==f.name||files[i].size!==f.size))throw fail(409,"Fichiers du torrent incomplets.");
      row.packing=true;
      return await pack(dirFor(id),done,temp,entry.source,abort);
    }finally{
      active.delete(id);
      if(owned&&!signal?.aborted){
        try{
          const info=await infoFor(row,cookie);
          if(info?.hash.toLowerCase()===btih&&info.save_path&&path.relative(dir,info.save_path)===""){
            await api("torrents/delete",new URLSearchParams({hashes:btih,deleteFiles:"false"}),cookie);
            await fsp.rm(dirFor(id),{recursive:true,force:true});
          }
        }catch{/* Leave the private staging directory intact if ownership is uncertain. */}
      }
      await api("auth/logout",new URLSearchParams(),cookie).catch(()=>{});
    }
  }
  async function act(data){
    if(data.op==="list"&&!enabled)return {enabled:false,jobs:[]};
    if(busy)throw fail(409,"Une opération BitTorrent est en cours.");
    busy=true;
    try{
      const cookie=await login();
      if(data.op==="list"){
        const jobs=[...active.values()].map(r=>({...view(r,r.info),automatic:true,...(r.packing?{state:"Archivage"}:{})}));
        for(const row of rows()){
          if(row.state==="published"){jobs.push(view(row));continue;}
          const info=await infoFor(row,cookie);
          if(info&&Number(info.total_size)>row.bytes){await control(row,info,"stop",cookie);jobs.push({...view(row,info),state:"size_mismatch"});}
          else jobs.push(view(row,info));
        }
        return {enabled:true,jobs};
      }
      const current=active.get(data.id);
      if(current){
        if(current.packing||!current.bytes||!["pause","resume"].includes(data.op))throw fail(409,"Opération indisponible.");
        const info=await infoFor(current,cookie);
        if(!info||info.hash!==current.info.hash)throw fail(409,"Torrent introuvable.");
        await control(current,info,data.op==="pause"?"stop":"start",cookie);
        current.paused=data.op==="pause";return {ok:true};
      }
      if(data.op==="add"){
        const title=typeof data.title==="string"?data.title.trim():"", file=data.file, bytes=Number(data.bytes),sha=String(data.sha256||"").toLowerCase();
        if(data.authorized!==true||!title||title.length>200||!isPackage(file)||!Number.isSafeInteger(bytes)||bytes<=0||bytes>MAX||!/^[a-f0-9]{64}$/.test(sha)||!!data.magnet===!!data.torrent)throw fail(400,"Autorisation, titre, archive, taille, SHA-256 et un seul torrent requis.");
        if(rows().filter(x=>x.state!=="published").length>=10)throw fail(429,"Limite de torrents actifs atteinte.");
        if(!canPublish(file)||fs.existsSync(path.join(root,file))||rows().some(x=>x.file.toLowerCase()===file.toLowerCase()&&x.state!=="published"))throw fail(409,"Archive déjà réservée.");
        const form=new FormData();
        if(data.magnet){
          if(typeof data.magnet!=="string"||data.magnet.length>8192)throw fail(400,"Magnet invalide.");
          let url;try{url=new URL(data.magnet);}catch{throw fail(400,"Magnet invalide.");}
          if(url.protocol!=="magnet:"||!url.searchParams.getAll("xt").some(x=>/^urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(x)))throw fail(400,"Magnet BitTorrent v1 invalide.");
          form.set("urls",data.magnet);
        }else{
          if(typeof data.torrent!=="string"||data.torrent.length>700000||!/^[A-Za-z0-9+/]+={0,2}$/.test(data.torrent))throw fail(400,"Fichier torrent invalide.");
          const content=Buffer.from(data.torrent,"base64");
          if(!content.length||content.length>512*1024||content[0]!==100)throw fail(400,"Fichier torrent invalide.");
          form.set("torrents",new Blob([content]),"approved.torrent");
        }
        const id=crypto.randomUUID();fs.mkdirSync(staging,{recursive:true,mode:0o700});
        if(path.relative(staging,fs.realpathSync(staging))!==""||fs.lstatSync(staging).isSymbolicLink())throw fail(409,"Dossier de torrent non sûr.");
        fs.mkdirSync(path.join(staging,id),{mode:0o700});const dir=dirFor(id);
        db.prepare("INSERT INTO ark_torrents VALUES(?,?,?,?,?,?)").run(id,title,file,bytes,sha,"queued");
        form.set("savepath",dir);form.set("tags","ark-"+id);form.set("autoTMM","false");form.set("contentLayout","NoSubfolder");form.set("stopped",data.autoVerified===true?"false":"true");
        try{const r=await api("torrents/add",form,cookie);if((await r.text()).trim()!=="Ok.")throw fail(502,"Torrent refusé ou en double.");}
        catch(e){db.prepare("UPDATE ark_torrents SET state='failed' WHERE id=?").run(id);throw e;}
        if(data.autoVerified===true&&!signal?.aborted)db.prepare("INSERT INTO ark_auto_verified VALUES(?)").run(id);
        return {id};
      }
      const row=db.prepare("SELECT * FROM ark_torrents WHERE id=?").get(String(data.id||""));
      if(!row||row.state==="published")throw fail(404,"Torrent inconnu.");
      const info=await infoFor(row,cookie);
      if(data.op==="pause"||data.op==="resume"){
        if(data.op==="resume"&&Number(info?.total_size)>row.bytes)throw fail(409,"Taille du torrent non conforme.");
        await control(row,info,data.op==="pause"?"stop":"start",cookie);return {ok:true};
      }
      if(data.op!=="publish")throw fail(400,"Opération inconnue.");
      if(!info||info.progress!==1||Number(info.total_size)!==row.bytes||Number(info.amount_left)!==0)throw fail(409,"Torrent incomplet ou taille non conforme.");
      await control(row,info,"stop",cookie);
      const dir=dirFor(row.id),files=await (await api("torrents/files?hash="+info.hash,null,cookie)).json();
      if(!Array.isArray(files)||files.length!==1||Number(files[0].size)!==row.bytes||files[0].progress!==1)throw fail(409,"Une seule archive complète est acceptée.");
      const name=files[0].name;if(!isPackage(name)||name!==path.basename(name))throw fail(409,"Archive torrent non compatible.");
      const source=path.join(dir,name),target=path.join(root,row.file),temp=path.join(root,".ark-upload-"+crypto.randomUUID()+".part");
      const st=await fsp.lstat(source);
      if(!st.isFile()||st.isSymbolicLink()||st.size!==row.bytes||path.relative(source,fs.realpathSync(source))!=="")throw fail(409,"Fichier torrent non sûr.");
      let handle,linked=false;
      try{
        handle=await fsp.open(source,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
        const actual=await handle.stat();if(actual.size!==row.bytes||!actual.isFile())throw fail(409,"Archive modifiée.");
        const hash=crypto.createHash("sha256");let bytes=0;
        await pipeline(handle.createReadStream({autoClose:false}),new Transform({transform(chunk,_,cb){bytes+=chunk.length;if(bytes>row.bytes)return cb(fail(409,"Taille dépassée."));hash.update(chunk);cb(null,chunk);}}),fs.createWriteStream(temp,{flags:"wx",mode:0o640}));
        if(bytes!==row.bytes||hash.digest("hex")!==row.sha)throw fail(409,"SHA-256 ou taille non conforme.");
        signal?.throwIfAborted();
        if(!canPublish(row.file))throw fail(409,"Nom réservé par le catalogue.");
        fs.linkSync(temp,target);linked=true;
        const stat=fs.statSync(target);
        remember({id:"torrent-"+row.id,title:row.title,file:row.file},row.sha,{stat});
        db.prepare("UPDATE ark_torrents SET state='published' WHERE id=?").run(row.id);
      }catch(e){if(linked)await fsp.unlink(target).catch(()=>{});throw e;}
      finally{await handle?.close().catch(()=>{});await fsp.unlink(temp).catch(()=>{});}
      return {ok:true};
    }finally{busy=false;}
  }
  return {act,health,advance,prepareMagnet,enabled};
}
module.exports={createTorrentManager};
