"use strict";
// Canonical metadata is operator supplied (e.g. an authorized IGDB export).
// Each source release reference has a single primary-key link; many refs can share a game.
function createLinker({db, titleKey, outcomeFor=()=>null}) {
  db.exec(`CREATE TABLE IF NOT EXISTS canonical_games(id INTEGER PRIMARY KEY, title TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS source_game_links(ref TEXT PRIMARY KEY, game_id INTEGER NOT NULL REFERENCES canonical_games(id), method TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS source_game_links_game ON source_game_links(game_id);`);
  const valid = value => Number.isSafeInteger(Number(value)) && Number(value)>0 ? Number(value) : null;
  let revision=0, cachedRevision=-1, index;
  function indexes() {
    if(cachedRevision===revision) return index;
    const ids=new Map(), steam=new Map(), names=new Map();
    const add=(m,k,id)=>{if(!k)return; if(!m.has(k))m.set(k,new Set()); m.get(k).add(id);};
    for(const row of db.prepare("SELECT * FROM canonical_games").all()){
      const g=JSON.parse(row.data); ids.set(row.id,g);
      for(const id of g.steamIds)add(steam,id,row.id);
      for(const name of [g.title,...g.aliases])add(names,titleKey(name),row.id);
    }
    cachedRevision=revision; return index={ids,steam,names};
  }
  function normalizeGame(row){
      const id=valid(row?.igdbId??row?.id), title=String(row?.name??row?.title??"").trim().slice(0,200);
      if(!id||!title)throw Object.assign(Error("Une fiche doit contenir un ID IGDB et un titre."),{status:400});
      const ext=Array.isArray(row.external_games)?row.external_games:[];
      const steamIds=[...new Set([row.steamAppId,row.steam_id,...(Array.isArray(row.steamIds)?row.steamIds:[]),...ext.filter(x=>x&&(x.category===1||x.external_game_source===1||String(x.external_game_source?.name||"").toLowerCase()==="steam")).map(x=>x.uid)].map(valid).filter(Boolean))].slice(0,32);
      const aliases=[...new Set([...(Array.isArray(row.aliases)?row.aliases:[]),...(Array.isArray(row.alternative_names)?row.alternative_names:[])].map(x=>typeof x==="string"?x:x?.name).filter(x=>typeof x==="string").map(x=>x.trim().slice(0,200)).filter(Boolean))].slice(0,40);
      const releaseDate=Number(row.first_release_date??row.releaseDate);
      return {id,title,steamIds,aliases,...(Number.isSafeInteger(releaseDate)&&releaseDate>0&&releaseDate<4102444800?{releaseDate}:{})};
  }
  function importGames(rows) {
    if(!Array.isArray(rows)||!rows.length||rows.length>500) throw Object.assign(Error("Import attendu : 1 à 500 fiches par lot."),{status:400});
    const games=rows.map(normalizeGame);
    db.exec("BEGIN");
    try {
      const put=db.prepare("INSERT INTO canonical_games VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,data=excluded.data");
      for(const g of games)put.run(g.id,g.title,JSON.stringify(g));
      db.exec("COMMIT");
    } catch(e){db.exec("ROLLBACK");throw e;}
    revision++; return {imported:games.length};
  }
  function match(row) {
    const {ids,steam,names}=indexes();
    const igdb=valid(row.igdbId), sid=valid(row.steamAppId);
    if(igdb){
      const g=ids.get(igdb);
      if(!g||sid&&g.steamIds.length&&!g.steamIds.includes(sid))return null;
      return {id:igdb,method:"igdb"};
    }
    const bySteam=sid&&steam.get(sid);
    if(bySteam?.size===1)return {id:[...bySteam][0],method:"steam"};
    if(bySteam?.size>1)return null;
    const byName=names.get(titleKey(row.title));
    if(byName?.size!==1)return null;
    const id=[...byName][0], g=ids.get(id);
    if(sid&&g.steamIds.length&&!g.steamIds.includes(sid))return null;
    return {id,method:"title"};
  }
  function rebuild(refs) {
    const persisted=new Map(db.prepare("SELECT ref,game_id,method FROM source_game_links").all().map(row=>[row.ref,{id:row.game_id,method:row.method}]));
    const out=new Map();
    const protectedLink=link=>link&&["manual","imported","excluded"].includes(link.method);
    db.exec("BEGIN");
    try{
      const put=db.prepare("INSERT INTO source_game_links VALUES(?,?,?) ON CONFLICT(ref) DO UPDATE SET game_id=excluded.game_id,method=excluded.method");
      const remove=db.prepare("DELETE FROM source_game_links WHERE ref=?");
      for(const row of refs){
        if(out.has(row.ref))continue;
        const old=persisted.get(row.ref), outcome=outcomeFor(row);
        const found=old?.method==="excluded"?null:protectedLink(old)?old:outcome?(outcome.status==="linked"&&match({...row,igdbId:outcome.id})?{id:outcome.id,method:"indexed"}:null):match(row);
        if(found){if(old?.id!==found.id||old?.method!==found.method)put.run(row.ref,found.id,found.method);out.set(row.ref,found);}
      }
      for(const [ref,old] of persisted)if(!out.has(ref)&&!protectedLink(old))remove.run(ref);
      db.exec("COMMIT");
    }catch(e){db.exec("ROLLBACK");throw e;}
    return out;
  }
  function exportGames(){return [...indexes().ids.values()];}
  function exportLinks(){return db.prepare("SELECT ref,game_id AS id,method FROM source_game_links ORDER BY ref").all();}
  function excludedRefs(){return db.prepare("SELECT ref FROM source_game_links WHERE method='excluded'").all().map(r=>r.ref);}
  function protectedRefs(){return db.prepare("SELECT ref FROM source_game_links WHERE method IN ('manual','imported')").all().map(r=>r.ref);}
  function importLinks(rows){
    if(!Array.isArray(rows)||rows.length>500)throw Object.assign(Error("Lot d’associations invalide."),{status:400});
    const normalized=rows.map(r=>{
      if(!r||!(/^[a-f0-9]{32}$/).test(r.ref)||!indexes().ids.has(valid(r.id))||!["manual","imported","igdb","steam","title","indexed","excluded"].includes(r.method))
        throw Object.assign(Error("Association ou fiche IGDB invalide."),{status:400});
      return {ref:r.ref,id:valid(r.id),method:["manual","excluded"].includes(r.method)?r.method:"imported"};
    });
    let imported=0;
    db.exec("BEGIN");
    try{
      const put=db.prepare("INSERT INTO source_game_links VALUES(?,?,?) ON CONFLICT(ref) DO UPDATE SET game_id=excluded.game_id,method=excluded.method WHERE source_game_links.method NOT IN ('manual','imported','excluded')");
      for(const r of normalized)imported+=Number(put.run(r.ref,r.id,r.method).changes);
      db.exec("COMMIT");
    }catch(e){db.exec("ROLLBACK");throw e;}
    return imported;
  }
  function manual(ref,id,refs) {
    if(!refs.some(r=>r.ref===ref)||!indexes().ids.has(valid(id)))throw Object.assign(Error("Référence ou jeu IGDB inconnu."),{status:400});
    db.prepare("INSERT INTO source_game_links VALUES(?,?,'manual') ON CONFLICT(ref) DO UPDATE SET game_id=excluded.game_id,method='manual'").run(ref,valid(id));
  }
  function manualMany(list,id,refs){
    const known=new Set(refs.map(r=>r.ref));if(!indexes().ids.has(valid(id))||list.some(ref=>!known.has(ref)))throw Object.assign(Error("Référence ou jeu IGDB inconnu."),{status:400});
    db.exec("BEGIN");try{
      const put=db.prepare("INSERT INTO source_game_links VALUES(?,?,'manual') ON CONFLICT(ref) DO UPDATE SET game_id=excluded.game_id,method='manual'");
      for(const ref of list)put.run(ref,valid(id));db.exec("COMMIT");
    }catch(e){db.exec("ROLLBACK");throw e;}
  }
  function exclude(ref,id,refs) {
    if(!refs.some(r=>r.ref===ref)||!indexes().ids.has(valid(id)))throw Object.assign(Error("Référence ou jeu IGDB inconnu."),{status:400});
    db.prepare("INSERT INTO source_game_links VALUES(?,?,'excluded') ON CONFLICT(ref) DO UPDATE SET game_id=excluded.game_id,method='excluded'").run(ref,valid(id));
  }
  function searchGames(title,offset=0){
    const key=titleKey(title);if(!key)throw Object.assign(Error("Saisis un titre."),{status:400});
    const rows=[...indexes().ids.values()].filter(g=>String(g.id)===title||[g.title,...g.aliases].some(n=>titleKey(n).includes(key)));
    rows.sort((a,b)=>Number(titleKey(b.title)===key)-Number(titleKey(a.title)===key)||a.title.localeCompare(b.title));
    return {games:rows.slice(offset,offset+50),offset,hasMore:rows.length>offset+50};
  }
  // Caller may include these deletes in a transaction with the indexer tables.
  function resetAll(){
    db.exec("DELETE FROM source_game_links; DELETE FROM canonical_games");
    revision++;
  }
  function clear(ref) {db.prepare("DELETE FROM source_game_links WHERE ref=?").run(ref);}
  return {normalizeGame,importGames,match,rebuild,manual,manualMany,exclude,excludedRefs,searchGames,resetAll,clear,exportGames,exportLinks,protectedRefs,importLinks,game:id=>indexes().ids.get(id),count:()=>indexes().ids.size};
}
module.exports={createLinker};
