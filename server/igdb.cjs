"use strict";
const fail=message=>Object.assign(Error(message),{status:400});
function createIgdb({db,fetchImpl=globalThis.fetch,signal}){
  db.exec("CREATE TABLE IF NOT EXISTS igdb_credentials(singleton INTEGER PRIMARY KEY CHECK(singleton=1), client_id TEXT NOT NULL, client_secret TEXT NOT NULL)");
  let token=null, next=0, tail=Promise.resolve(), queued=0, busy=false;
  const credentials=()=>db.prepare("SELECT client_id,client_secret FROM igdb_credentials WHERE singleton=1").get();
  const status=()=>({configured:!!credentials()});
  async function auth(c){
    const res=await fetchImpl("https://id.twitch.tv/oauth2/token",{method:"POST",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(10000)]),body:new URLSearchParams({client_id:c.client_id,client_secret:c.client_secret,grant_type:"client_credentials"})});
    if(!res.ok)throw fail("Identifiants Twitch/IGDB refusés (HTTP "+res.status+").");
    const doc=await res.json();
    if(typeof doc.access_token!=="string"||!Number.isFinite(doc.expires_in))throw fail("Réponse OAuth invalide.");
    return {value:doc.access_token,expires:Date.now()+Math.max(0,doc.expires_in-60)*1000};
  }
  async function exclusive(fn){
    if(queued>=8)throw fail("Trop de recherches IGDB en attente. Réessaie.");
    queued++;
    const run=tail.then(async()=>{if(signal.aborted)throw fail("Serveur arrêté.");busy=true;try{return await fn();}finally{busy=false;}});
    tail=run.catch(()=>{});try{return await run;}finally{queued--;}
  }
  async function save(id,secret){return exclusive(async()=>{
    if(!/^[a-zA-Z0-9_-]{8,128}$/.test(id||"")||! /^[a-zA-Z0-9_-]{8,256}$/.test(secret||""))throw fail("Client ID ou Client Secret invalide.");
    const c={client_id:id,client_secret:secret};
    const verified=await auth(c);
    db.prepare("INSERT OR REPLACE INTO igdb_credentials VALUES(1,?,?)").run(id,secret);token=verified;
    return status();
  });}
  async function queryGames(title,igdbId,page=null){return exclusive(async()=>{
    const c=credentials();if(!c)throw fail("Configure la connexion IGDB.");
    if(typeof title!=="string"||!title.trim()||title.length>200)throw fail("Titre invalide.");
    if(!token||Date.now()>=token.expires)token=await auth(c);
    // Dots between words are common filename separators, not search syntax.
    // Preserve decimal numbers in real game titles and escape APICalypse input.
    const normalized=require("./game-linker.mjs").cleanSearchTitle(title).replace(/[\x00-\x1f]/g," ").replace(/(?<!\d)\.|\.(?!\d)/g," ").replace(/\s+/g," ").trim();
    if(!normalized&&!igdbId)throw fail("Titre invalide.");
    const literal=JSON.stringify(normalized);
    const fields="fields id,name,first_release_date,platforms,game_type,version_parent,alternative_names.name,game_localizations.name,external_games.uid,external_games.category,external_games.external_game_source.name;";
    const offset=page===null?0:Number(page);
    if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw fail("Page IGDB invalide.");
    const limit=page===null?20:51;
    const query=Number.isSafeInteger(igdbId)&&igdbId>0?"where id = "+igdbId+"; "+fields+" limit 1;":"search "+literal+"; "+fields+" limit "+limit+"; offset "+offset+";";
    async function request(){
      const wait=Math.max(0,next-Date.now());if(wait>5000)throw Object.assign(fail("IGDB limite temporairement les requêtes. Réessaie dans "+Math.ceil(wait/1000)+" s."),{retryAfterMs:wait});if(wait)await require("node:timers/promises").setTimeout(wait,undefined,{signal});
      next=Date.now()+350;
      return fetchImpl("https://api.igdb.com/v4/games",{method:"POST",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(10000)]),headers:{"Client-ID":c.client_id,Authorization:"Bearer "+token.value,Accept:"application/json","Content-Type":"text/plain"},body:query});
    }
    let res=await request();if(res.status===401){token=await auth(c);res=await request();}
    if(!res.ok){
      const error=fail("IGDB indisponible (HTTP "+res.status+").");
      if(res.status===429){
        const header=res.headers.get("retry-after"), seconds=Number(header);
        error.retryAfterMs=header&&Number.isFinite(seconds)?Math.max(1000,seconds*1000):header&&Number.isFinite(Date.parse(header))?Math.max(1000,Date.parse(header)-Date.now()):30000;
        next=Math.max(next,Date.now()+error.retryAfterMs);
      }
      throw error;
    }
    const data=await res.json();if(!Array.isArray(data))throw fail("Réponse IGDB invalide.");
    return page===null?{games:data.slice(0,20)}:{games:data.slice(0,50),offset,hasMore:data.length>50};
  });}
  function clear(){if(busy||queued)throw fail("Une requête IGDB est déjà en cours.");db.exec("DELETE FROM igdb_credentials");token=null;return status();}
  const disconnect=()=>exclusive(async()=>{db.exec("DELETE FROM igdb_credentials");token=null;return status();});
  const search=title=>queryGames(title);
  const searchPage=(title,offset=0)=>queryGames(title,null,offset);
  const lookup=(row,title)=>queryGames(title,Number(row.igdbId),0);
  return {status,save,search,searchPage,lookup,clear,disconnect};
}
module.exports={createIgdb};

