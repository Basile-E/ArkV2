"use strict";
// Canonical metadata is operator supplied (e.g. an authorized IGDB export).
// Each source release reference has a single primary-key link; many refs can share a game.
function createLinker({db, titleKey}) {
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
  function importGames(rows) {
    if(!Array.isArray(rows)||!rows.length||rows.length>500) throw Object.assign(Error("Import attendu : 1 à 500 fiches par lot."),{status:400});
    const games=rows.map(row=>{
      const id=valid(row?.igdbId??row?.id), title=String(row?.name??row?.title??"").trim().slice(0,200);
      if(!id||!title)throw Object.assign(Error("Une fiche doit contenir un ID IGDB et un titre."),{status:400});
      const ext=Array.isArray(row.external_games)?row.external_games:[];
      const steamIds=[...new Set([row.steamAppId,row.steam_id,...(Array.isArray(row.steamIds)?row.steamIds:[]),...ext.filter(x=>x&&(x.category===1||x.external_game_source===1||String(x.external_game_source?.name||"").toLowerCase()==="steam")).map(x=>x.uid)].map(valid).filter(Boolean))].slice(0,32);
      const aliases=[...new Set([...(Array.isArray(row.aliases)?row.aliases:[]),...(Array.isArray(row.alternative_names)?row.alternative_names:[])].map(x=>typeof x==="string"?x:x?.name).filter(x=>typeof x==="string").map(x=>x.trim().slice(0,200)).filter(Boolean))].slice(0,40);
      return {id,title,steamIds,aliases};
    });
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
    const manual=new Map(db.prepare("SELECT ref,game_id FROM source_game_links WHERE method='manual'").all().map(row=>[row.ref,row.game_id]));
    const out=new Map();
    db.exec("BEGIN");
    try{
      db.exec("DELETE FROM source_game_links WHERE method!='manual'");
      const put=db.prepare("INSERT INTO source_game_links VALUES(?,?,?)");
      for(const row of refs){
        if(out.has(row.ref))continue;
        const id=manual.get(row.ref);
        const found=id?{id,method:"manual"}:match(row);
        if(found){if(!id)put.run(row.ref,found.id,found.method);out.set(row.ref,found);}
      }
      db.exec("COMMIT");
    }catch(e){db.exec("ROLLBACK");throw e;}
    return out;
  }
  function manual(ref,id,refs) {
    if(!refs.some(r=>r.ref===ref)||!indexes().ids.has(valid(id)))throw Object.assign(Error("Référence ou jeu IGDB inconnu."),{status:400});
    db.prepare("INSERT INTO source_game_links VALUES(?,?,'manual') ON CONFLICT(ref) DO UPDATE SET game_id=excluded.game_id,method='manual'").run(ref,valid(id));
  }
  function clear(ref) {db.prepare("DELETE FROM source_game_links WHERE ref=?").run(ref);}
  return {importGames,match,rebuild,manual,clear,game:id=>indexes().ids.get(id),count:()=>indexes().ids.size};
}
module.exports={createLinker};
