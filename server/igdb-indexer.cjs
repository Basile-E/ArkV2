"use strict";
const {createHash}=require("node:crypto");
const {rankCandidates,parseTitle}=require("./game-linker.mjs");
const invalid=message=>Object.assign(Error(message),{status:400});
const validId=value=>Number.isSafeInteger(Number(value))&&Number(value)>0?Number(value):null;
function createIgdbIndexer({db,igdb,linker,getRefs,onChange,signal,interval=350,autoSchedule=true}){
  db.exec(`CREATE TABLE IF NOT EXISTS igdb_index_results(key TEXT PRIMARY KEY, status TEXT NOT NULL, game_id INTEGER, candidates TEXT NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS igdb_index_state(id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL, retry_at INTEGER NOT NULL, failures INTEGER NOT NULL, last_error TEXT NOT NULL);
    INSERT OR IGNORE INTO igdb_index_state VALUES(1,0,0,0,'');`);
  const results=new Map(db.prepare("SELECT * FROM igdb_index_results").all().map(r=>[r.key,{status:r.status,id:r.game_id,candidates:JSON.parse(r.candidates),updated:r.updated}]));
  const keyOf=row=>{
    const parsed=parseTitle(row.title);
    const key=["identity-v2",parsed.kind,parsed.key,validId(row.igdbId),validId(row.steamAppId)];
    if(row.gogId||row.year||parsed.year||row.platformId)key.push(row.gogId||null,row.year||parsed.year||null,row.platformId||null);
    return createHash("sha256").update(JSON.stringify(key)).digest("hex");
  };
  let sourceSnapshot=null, groups=[], cursor=0, timer=null, running=false,currentTitle="",closed=false,epoch=0;
  const state=()=>db.prepare("SELECT enabled,retry_at,failures,last_error FROM igdb_index_state WHERE id=1").get();
  const outcome=row=>results.get(keyOf(row));
  function sync(){
    const refs=getRefs();
    if(refs===sourceSnapshot)return;
    const map=new Map();
    for(const row of refs){const key=keyOf(row);if(!map.has(key))map.set(key,{key,row,refs:new Set()});map.get(key).refs.add(row.ref);}
    sourceSnapshot=refs;groups=[...map.values()];cursor=0;
    // Previously saved automatic links must still satisfy today's identity
    // policy. Manual/imported/excluded links are kept independently.
    const remove=db.prepare("DELETE FROM igdb_index_results WHERE key=?");
    for(const group of groups){
      const cached=results.get(group.key);
      if(cached?.status==="linked"&&linker.match(group.row)?.id!==cached.id){
        remove.run(group.key);results.delete(group.key);
      }
    }
  }
  function status(){
    sync();
    const st=state(),manual=new Set(linker.protectedRefs()),excluded=new Set(linker.excludedRefs()),counts={total:0,processed:0,linked:0,ambiguous:0,unmatched:0,excluded:0,pending:0,unique:groups.length};
    for(const group of groups){
      const result=results.get(group.key);
      for(const ref of group.refs){
        counts.total++;
        const kind=excluded.has(ref)?"excluded":manual.has(ref)?"linked":result?.status||"pending";
        counts[kind]++;
        if(kind!=="pending")counts.processed++;
      }
    }
    const phase=!st.enabled?"paused":!igdb.status().configured?"disconnected":st.retry_at>Date.now()?"retrying":counts.pending?"running":"complete";
    return {...counts,enabled:!!st.enabled,phase,running,currentTitle,retryAt:st.retry_at||null,error:st.last_error||null};
  }
  function save(key,result){
    db.prepare("INSERT INTO igdb_index_results VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET status=excluded.status,game_id=excluded.game_id,candidates=excluded.candidates,updated=excluded.updated").run(key,result.status,result.id??null,JSON.stringify(result.candidates),result.updated);
    results.set(key,result);
  }
  function choose(row,games){
    const unique=[...new Map(games.filter(g=>validId(g.id)&&typeof g.name==="string").map(g=>[Number(g.id),g])).values()];
    const normalized=unique.map(linker.normalizeGame);
    const decision=rankCandidates(row,normalized);
    if(decision.selected){
      const game=unique.find(g=>Number(g.id)===decision.selected.id);
      return {status:"linked",id:decision.selected.id,candidates:[decision.selected.id],games:[game]};
    }
    const ids=decision.ranked.slice(0,20).map(g=>g.id);
    return {status:ids.length?"ambiguous":"unmatched",id:null,candidates:ids,games:ids.map(id=>unique.find(g=>Number(g.id)===id))};
  }
  async function tick(){
    if(closed||running||signal.aborted)return;
    const st=state();if(!st.enabled||!igdb.status().configured||st.retry_at>Date.now())return;
    sync();
    const protectedRefs=new Set([...linker.protectedRefs(),...linker.excludedRefs()]);
    let group;
    while(cursor<groups.length){const g=groups[cursor++];if(!results.has(g.key)&&[...g.refs].some(ref=>!protectedRefs.has(ref))){group=g;break;}}
    if(!group)return;
    const generation=epoch;running=true;currentTitle=group.row.title;
    try{
      const parsed=parseTitle(group.row.title);
      const queries=[parsed.title||group.row.title];
      if(!group.row.igdbId){
        if(parsed.key!==parsed.title.toLowerCase())queries.push(parsed.key);
        const base=parsed.title.split(/\s*[:–—]\s*|\s+-\s+/)[0].trim();
        if(base.length>=4&&base!==parsed.title)queries.push(base);
      }
      const games=[];
      let decision;
      for(const query of new Set(queries)){
        const data=await igdb.lookup(group.row,query);
        if(closed||signal.aborted||generation!==epoch)return;
        games.push(...data.games);
        decision=choose(group.row,games);
        if(decision.status==="linked")break;
      }
      if(decision.games.length)linker.importGames(decision.games);
      if(decision.status==="linked"&&linker.match(group.row)?.id!==decision.id){
        decision.status="ambiguous";decision.id=null;
      }
      save(group.key,{status:decision.status,id:decision.id,candidates:decision.candidates,updated:Date.now()});
      db.prepare("UPDATE igdb_index_state SET retry_at=0,failures=0,last_error='' WHERE id=1").run();
      onChange();
    }catch(error){
      if(closed||signal.aborted||generation!==epoch)return;
      cursor=0;
      const failures=st.failures+1;
      const delay=Math.max(Number(error.retryAfterMs)||0,Math.min(300000,1000*2**Math.min(failures,8)));
      db.prepare("UPDATE igdb_index_state SET retry_at=?,failures=?,last_error=? WHERE id=1").run(Date.now()+delay,failures,"IGDB temporairement indisponible ; reprise automatique.");
    }finally{running=false;currentTitle="";}
  }
  function schedule(){
    if(closed||!autoSchedule)return;
    timer=setTimeout(async()=>{try{await tick();}finally{schedule();}},interval);
    timer.unref?.();
  }
  function start(){db.prepare("UPDATE igdb_index_state SET enabled=1 WHERE id=1").run();cursor=0;return status();}
  function pause(){db.prepare("UPDATE igdb_index_state SET enabled=0 WHERE id=1").run();return status();}
  function retry(){
    db.exec("DELETE FROM igdb_index_results WHERE status IN ('ambiguous','unmatched')");
    for(const [key,result] of results)if(result.status!=="linked")results.delete(key);
    cursor=0;onChange();return start();
  }
  function reset(){
    // Invalidate any API response that was already in flight.
    epoch++;
    db.exec("BEGIN");
    try{
      linker.resetAll();
      db.exec("DELETE FROM igdb_index_results; UPDATE igdb_index_state SET enabled=0,retry_at=0,failures=0,last_error='' WHERE id=1");
      db.exec("COMMIT");
    }catch(error){db.exec("ROLLBACK");throw error;}
    results.clear();cursor=0;currentTitle="";onChange();
    return status();
  }
  function review(offset=0){
    sync();const skip=Math.max(0,Number.isSafeInteger(offset)?offset:0),out=[];
    const protectedRefs=new Set([...linker.protectedRefs(),...linker.excludedRefs()]);
    let count=0;
    for(const group of groups){
      const result=results.get(group.key);
      if(!result||result.status==="linked")continue;
      for(const ref of group.refs){if(protectedRefs.has(ref))continue;
        if(count++<skip)continue;
        if(out.length<50)out.push({ref,title:group.row.title,status:result.status,candidates:result.candidates.map(id=>{const game=linker.game(id);return {id,releaseDate:game?.releaseDate??null,title:game?.title||"IGDB "+id,...(game?linker.compare(group.row,game):{})};})});
      }
    }
    return {items:out,total:count,offset:skip};
  }
  function exportResults(){return [...results].map(([key,r])=>({key,...r}));}
  function importResults(rows){
    if(!Array.isArray(rows)||rows.length>500)throw invalid("Lot de résultats invalide.");
    const normalized=rows.map(r=>{
      if(!r||!(/^[a-f0-9]{64}$/).test(r.key)||!["linked","unmatched","ambiguous"].includes(r.status)||!Array.isArray(r.candidates)||r.candidates.length>20)throw invalid("Résultat d’indexation invalide.");
      const candidates=r.candidates.map(validId);
      const id=validId(r.id);
      if(candidates.some(x=>!x||!linker.game(x))||(r.status==="linked"&&(!id||!linker.game(id)||!candidates.includes(id)))||(r.status!=="linked"&&id))throw invalid("Fiche IGDB absente ou résultat incohérent.");
      return {key:r.key,status:r.status,id,candidates,updated:Number.isSafeInteger(r.updated)&&r.updated>0?r.updated:Date.now()};
    });
    let imported=0;
    for(const {key,...result} of normalized){if(results.has(key))continue;save(key,result);imported++;}
    cursor=0;onChange();return imported;
  }
  function close(){closed=true;clearTimeout(timer);}
  signal.addEventListener("abort",close,{once:true});schedule();
  return {status,start,pause,retry,reset,wake:()=>{cursor=0;},review,outcome,exportResults,importResults,tick,close};
}
module.exports={createIgdbIndexer};

