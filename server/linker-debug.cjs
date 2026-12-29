"use strict";
// Inspect individual source references, never the deduplicated catalogue.
// The submitted game is an administrator-selected IGDB/local search result.
const bad=message=>Object.assign(Error(message),{status:400});
function createLinkerDebug({linker,titleKey,getRefs,getLinks,outcomeFor,changed}){
  const pageSize=50;
  function collect(game,query=""){
    const keys=new Set([game.title,...game.aliases].map(titleKey).filter(Boolean));
    const steam=new Set(game.steamIds),q=titleKey(query);
    const refs=getRefs(),links=getLinks(),excluded=new Set(linker.excludedRefs());
    const matches=[],seen=new Set();let linked=0,recommended=0;
    for(const row of refs){
      if(seen.has(row.ref))continue;seen.add(row.ref);
      const old=links.get(row.ref),key=titleKey(row.title);
      const exact=keys.has(key),byId=Number(row.igdbId)===game.id,bySteam=steam.has(Number(row.steamAppId));
      const close=[...keys].some(k=>k.length>=3&&key.length>=3&&(key.includes(k)||k.includes(key)||k.split(" ").slice(0,-1).join(" ").length>=3&&key.startsWith(k.split(" ").slice(0,-1).join(" ")+" ")));
      const existing=old?.id===game.id,blocked=excluded.has(row.ref);
      const include=q?(key.includes(q)||String(row.indexName||"").toLowerCase().includes(query.toLowerCase())||String(row.steamAppId||"")===query||String(row.igdbId||"")===query):(existing||byId||bySteam||exact||close);
      if(!include&&!existing&&!byId&&!bySteam&&!exact)continue;
      const evidence=linker.compare(row,game),contradiction=evidence.conflicts.length>0;
      const outcome=outcomeFor(row);
      const otherKnown=linker.match(row);
      const selected=linker.decision(row,game).selected;
      let state,reason;
      if(existing){state="linked";reason="Association existante";linked++;}
      else if(blocked){state="excluded";reason="Référence mise de côté manuellement";}
      else if(contradiction||old||otherKnown&&otherKnown.id!==game.id||outcome?.status==="linked"&&outcome.id!==game.id){
        state="conflict";reason=old?"Déjà liée à une autre fiche":"Identifiant ou correspondance contradictoire";
      }else if(selected?.id===game.id&&evidence.eligible&&(!["title","alias"].includes(evidence.method)||outcome?.status!=="ambiguous")){
        state="recommended";reason=evidence.reasons.join(" ; ")||"Correspondance vérifiée";recommended++;
      }else{state="candidate";reason=exact?"Plusieurs fiches possibles":"Titre proche ou recherche manuelle";}
      // Without a text filter, include only relevant references. A manual search
      // may deliberately locate an unrelated title, which still needs confirmation.
      if(!include)continue;
      matches.push({ref:row.ref,title:row.title,sourceName:row.indexName,steamAppId:row.steamAppId||null,igdbId:row.igdbId||null,local:!!row.localGameId,importable:!!row.source,download:row.download||{reason:row.unavailableReason||null,hashProvided:!!row.source?.sha256},state,reason,confidence:evidence.score,matchEvidence:evidence.reasons,matchConflicts:evidence.conflicts,link:old?{...old,title:linker.game(old.id)?.title||"IGDB "+old.id}:null});
    }
    const rank={linked:0,recommended:1,conflict:2,candidate:3,excluded:4};
    matches.sort((a,b)=>rank[a.state]-rank[b.state]||a.title.localeCompare(b.title)||String(a.sourceName||"").localeCompare(String(b.sourceName||"")));
    return {matches,linked,recommended};
  }
  function execute(data){
    const game=linker.normalizeGame(data.game);
    const action=data.action||"inspect";
    const offset=Number(data.offset??0),query=String(data.query||"").trim().slice(0,200);
    if(!Number.isSafeInteger(offset)||offset<0)throw bad("Page invalide.");
    let applied=0;
    if(action==="run"){
      const choices=collect(game).matches.filter(r=>r.state==="recommended");
      linker.importGames([game]);
      linker.manualMany(choices.map(r=>r.ref),game.id,getRefs());
      applied=choices.length;changed();
    }else if(["assign","unlink","reset"].includes(action)){
      const refs=getRefs(),old=getLinks().get(data.ref);
      if(!refs.some(r=>r.ref===data.ref))throw bad("Cette référence n’est plus disponible. Actualise les sources.");
      if(action==="assign"){
        if((old?.id||null)!==(data.expectedId??null))throw Object.assign(Error("L’association a changé. Actualise le diagnostic."),{status:409});
        linker.importGames([game]);linker.manual(data.ref,game.id,refs);applied=1;
      }else if(action==="unlink"){
        if(old?.id!==game.id)throw Object.assign(Error("Cette référence n’est plus liée à ce jeu."),{status:409});
        linker.exclude(data.ref,game.id,refs);applied=1;
      }else{linker.clear(data.ref);applied=1;}
      changed();
    }else if(action!=="inspect")throw bad("Action de diagnostic invalide.");
    const {matches,linked,recommended}=collect(game,query);
    // linked and recommended are global, even when a search narrows the page.
    return {game,linked,recommended,total:matches.length,offset,items:matches.slice(offset,offset+pageSize),applied};
  }
  return {execute};
}
module.exports={createLinkerDebug};
