// Generated from packages/game-linker/src/index.mts; do not edit.
/** Pure Ark title identity engine. No network, filesystem, indexer or download dependency. */
                        
                
                         
                             
                        
                       
                             
  
                             
             
                
                     
                      
                    
                       
                         
                    
                         
  
                           
                                                                          
                                                 
  
                        
                                                                                                     
                                                            
  

export function normalizeTitle(value         )         {
  return typeof value === "string" ? value.replace(/[™®©℠]/gu, "").normalize("NFKD")
    .replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/gu, "").replace(/&/gu, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/gu, " ") : "";
}

const romans = "i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx xxi xxii xxiii xxiv xxv xxvi xxvii xxviii xxix xxx".split(" ");
export function numeralSignature(key        )         {
  return key.split(" ").flatMap(token => /^\d+$/.test(token) ? [String(Number(token))]
    : romans.includes(token) ? [String(romans.indexOf(token) + 1)] : []).join(".");
}
export function canonicalKey(value         )         {
  const tokens = normalizeTitle(value).split(" ");
  // Convert final series numbers, and unambiguous multi-character numerals
  // in the middle; leave ordinary I, V and X in multi-word titles alone.
  return tokens.map((token, i) => romans.includes(token) && (i === tokens.length - 1 || token.length > 1)
    ? String(romans.indexOf(token) + 1) : token).join(" ");
}

const VERSION = /(?:^|[\s._,–—-])((?:build|patch|version|update|hotfix)[ ._#:-]*\d+(?:[._-]\d+)*|v\.?\d+(?:[._-]\d+)*(?:[a-z]\d*)?|\d+\.\d+(?:[._-]\d+)+(?:[a-z]\d*)?)$/i;
const EDITION = /(?:[\s:–—,-]+)((?:(?:digital\s+)?(?:deluxe|ultimate|standard|gold|complete|collector'?s|premium)\s+edition|game of the year(?:\s+edition)?|goty))$/i;
const EXTRA = /(?:^|[\s:–—,-])(?:demo|playtest|soundtrack|artbook|dlc|expansion)\s*$/i;
const DISTINCT = /\b(?:remake|remaster(?:ed)?|definitive edition|enhanced edition|director'?s cut)\b/i;

export function cleanSearchTitle(title        )         {
  let cleaned=title.trim().slice(0,500).replace(/\.(?:zip|7z|rar|iso|torrent|tar\.gz)$/i,"");
  // Peel only known trailing release markers. Preserve real subtitles, years and editions.
  for(let i=0;i<12;i++){
    const next=cleaned
      .replace(/-EMPRESS$/i,"")
      .replace(/(?:[\s._-]+|\s*\[)(?:repack|multi[0-9]{1,2}|win(?:32|64)|x(?:64|86)|proper|crack[ ._-]*fix|vrackfix|hotfix[ ._-]*\d+|build[ ._-]*\d+|v\d+(?:[._]\d+)+)(?:\])?$/i,"")
      .replace(/\s*\((?:multi\d+|repack|x64|win64)\)$/i,"")
      .replace(/[\s._-]+(?:vrackfix|crack[ ._-]*fix)-[a-z0-9]+$/i,"").trim();
    if(!next||next===cleaned)break;
    cleaned=next;
  }
  return (cleaned || title).replace(/(?<!\d)\.|\.(?!\d)|_/g, " ").replace(/\s+/g," ").trim();
}

export function parseTitle(raw         )              {
  let title = typeof raw === "string" ? raw.trim().slice(0, 500) : "";
  const original = title;
  title = title.replace(/\.(?:zip|rar|7z|iso|torrent)$/i,"");
  let year                = null, version                = null, edition                = null;
  // Only strip recognized trailing metadata. Unknown subtitles and bracketed
  // text are identity evidence, not noise.
  title = title.replace(/\s+\+\s*(?:all\s+|\d+\s*)?(?:dlcs?|extras|bonus content|soundtrack)\b.*$/i, "");
  for (let i = 0; i < 10; i++) {
    const before = title;
    title = title.replace(/[\s._,–—-]+$/u, "").trim();
    title = title.replace(/\s*[[(](19\d{2}|20\d{2})[\])]$/u, (_, value        ) => {
      year ??= Number(value); return "";
    });
    title = title.replace(/\s*[[(]((?:v\s*\d|build\s*\d|version\s*\d)[\w.\s-]*)[\])]$/i, (_, value        ) => {
      version ??= value.trim(); return "";
    });
    title = title.replace(/\s*[[(](?:portable|early access|multi\d+)[\])]$/i, "");
    title = title.replace(/\s*[[(](\d+\.\d+(?:[._-]\d+)+(?:[a-z]\d*)?)[\])]$/i, (_, value        ) => { version ??= value.trim(); return ""; });
    title = title.replace(VERSION, (_, value        ) => { version ??= value.trim(); return ""; });
    // Preserve the actual edition in the title key. It may identify a separate
    // IGDB product; the stripped form is only used to suggest a candidate.
    const editionMatch = title.match(EDITION);
    if (editionMatch) edition ??= editionMatch[1];
    if(before===title)title=cleanSearchTitle(title);
    if (before === title) break;
  }
  title = title.trim() || original;
  return { title, key: canonicalKey(title), year, version, edition, kind: EXTRA.test(title) ? "extra" : "game" };
}

export function titleKey(value         )         {
  return parseTitle(value).key;
}

export function positiveId(value         )                {
  const n = typeof value === "number" || typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
export function nativeId(value         )                {
  const id = typeof value === "string" ? value : positiveId(value)?.toString();
  return id && /^[1-9]\d{0,19}$/.test(id) && BigInt(id) <= 18446744073709551615n ? id : null;
}

/** Operator-controlled local folder hints only; never infer identifiers from
 * arbitrary remote catalogue titles. Multiple conflicting tags stay unparsed. */
export function localIdentity(raw        )           {
  const hints = Array.from(raw.matchAll(/[{[(]\s*(igdb|steam)[-:= ]+(\d{1,15})\s*[}\])]/gi));
  const igdb = [...new Set(hints.filter(m=>m[1].toLowerCase()==="igdb").map(m=>positiveId(m[2])).filter(Boolean))];
  const steam = [...new Set(hints.filter(m=>m[1].toLowerCase()==="steam").map(m=>positiveId(m[2])).filter(Boolean))];
  if(igdb.length>1||steam.length>1)return {title:raw};
  return {title:raw.replace(/[{[(]\s*(?:igdb|steam)[-:= ]+\d{1,15}\s*[}\])]/gi," ").trim()||raw,
    ...(igdb.length?{igdbId:igdb[0]}:{}),...(steam.length?{steamAppId:steam[0]}:{})};
}

/** Bounded, Unicode-aware edit similarity for review candidates only. */
export function similarity(left        , right        )         {
  const a = Array.from(left).slice(0, 256), b = Array.from(right).slice(0, 256);
  if (!a.length || !b.length) return 0;
  let prev = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(next[j-1]+1, prev[j]+1, prev[j-1]+Number(a[i-1] !== b[j-1]));
    prev = next;
  }
  return 1 - prev[b.length] / Math.max(a.length,b.length);
}

export function compareIdentity(ref          , game               )           {
  const input = parseTitle(ref.title);
  const target = parseTitle(game.title);
  const aliases = (game.aliases || []).map(parseTitle);
  const exact = !!input.key && input.key === target.key;
  const alias = !!input.key && aliases.some(a => a.key === input.key);
  const refIgdb = positiveId(ref.igdbId), refSteam = positiveId(ref.steamAppId), refGog = nativeId(ref.gogId);
  const steamIds = game.steamIds || [], gogIds = game.gogIds || [];
  const byId = refIgdb === game.id, bySteam = !!refSteam && steamIds.includes(refSteam), byGog = !!refGog && gogIds.includes(refGog);
  const reasons           = [], conflicts           = [];
  if (refIgdb && !byId) conflicts.push("ID IGDB contradictoire");
  if (refSteam && steamIds.length && !bySteam) conflicts.push("ID Steam contradictoire");
  if (refGog && gogIds.length && !byGog) conflicts.push("ID GOG contradictoire");
  const inputYear = ref.year ?? input.year;
  const targetYear = game.releaseDate ? new Date(game.releaseDate * 1000).getUTCFullYear() : target.year;
  if (inputYear && targetYear && inputYear !== targetYear) conflicts.push("Année contradictoire");
  if (ref.platformId && game.platformIds?.length && !game.platformIds.includes(ref.platformId)) conflicts.push("Plateforme contradictoire");
  let method                     = "none", score = 0;
  if (byId || bySteam || byGog) {
    method = byId ? "igdb" : bySteam ? "steam" : "gog"; score = 100;
    reasons.push("Identifiant externe exact");
  } else if (exact || alias) {
    method = exact ? "title" : "alias"; score = exact ? 98 : 95;
    reasons.push(exact ? "Titre normalisé exact" : "Alias officiel exact");
  } else {
    const candidates = [target, ...aliases];
    const similar = Math.max(...candidates.map(a => similarity(input.key, a.key)));
    const sameNumbers = candidates.some(a => numeralSignature(input.key) === numeralSignature(a.key));
    const editionBase = canonicalKey(input.title.replace(EDITION, "")) === canonicalKey(target.title.replace(EDITION, ""));
    if (similar >= .7 || editionBase) {
      method = "fuzzy"; score = Math.min(89, Math.round(similar * 85 + (editionBase ? 10 : 0)));
      reasons.push(editionBase ? "Édition proche, à confirmer" : "Titre proche, à confirmer");
    }
    if (method === "fuzzy" && !sameNumbers) conflicts.push("Numéro de jeu différent");
    if (DISTINCT.test(input.title) !== DISTINCT.test(target.title) && method === "fuzzy") conflicts.push("Remake ou remaster distinct");
  }
  if ((input.kind !== target.kind || input.kind === "game" && [1,2,4,7,13,14].includes(game.gameType ?? -1)) && !byId && !bySteam && !byGog) conflicts.push("Type de contenu différent");
  if (inputYear && targetYear && inputYear === targetYear) reasons.push("Année confirmée");
  if (ref.platformId && game.platformIds?.includes(ref.platformId)) reasons.push("Plateforme confirmée");
  if (inputYear && !targetYear && score < 100) { score = Math.min(score, 89); reasons.push("Année non vérifiée"); }
  if (ref.platformId && !game.platformIds?.length && score < 100) { score = Math.min(score, 89); reasons.push("Plateforme non vérifiée"); }
  const eligible = conflicts.length === 0 && score >= 95;
  return {id:game.id, score:conflicts.length ? 0 : score, method, reasons, conflicts, eligible};
}

export function rankCandidates(ref          , games                 ) {
  const ranked = games.map(game => compareIdentity(ref, game)).sort((a,b) => b.score-a.score || a.id-b.id);
  const eligible = ranked.filter(x => x.eligible);
  const byId = eligible.filter(x => x.method === "igdb" || x.method === "steam" || x.method === "gog");
  // Unknown metadata does not make an exact title preferable to an exact ID;
  // multiple plausible identities deliberately remain ambiguous.
  const strong = byId.length ? byId : eligible;
  const selected = strong.length === 1 ? strong[0] : null;
  return { selected, ranked, status: selected ? "linked" : ranked.length ? "ambiguous" : "unmatched" };
}

  // Existing ArkV2 v0.2.10 catalogue display/search key (compatibility only).
  // Not used for new canonical identity decisions or granting download access.
  const legacyRoman = new Map("i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx".split(" ").map((n,i)=>[n,String(i+1)]));
  const plainTitle = (title         ) => String(title || "").replace(/[™®©]/gu,"")
    .normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/gu,"")
    .replace(/['’]/gu,"").replace(/&/gu," and ");
  const words = (text        ) => text.replace(/[^\p{L}\p{N}]+/gu," ").trim();
  export function legacyCatalogKey(title         ) {
    let value = cleanSearchTitle(plainTitle(title));
    const original = words(value);
    value = value.replace(/^\[(?:fitgirl|dodi|repack|multi\d+)[^\]]*\]\s*/u,"");
    let previous;
    do {
      previous = value;
      value = value
        .replace(/\s*(?:\[(?:\d+\.\d+|v\.?\s*\d|build\s*\d|multi\d|repack|fitgirl|dodi|steamrip|gog|early access|portable|dlcs?\b|\d+\s*dlc)[^\]]*\]|\((?:\d+\.\d+|v\.?\s*\d|build\s*\d|multi\d|repack|fitgirl|dodi|gog|early access|portable|dlcs?\b|\d+\s*dlc)[^)]*\))$/u,"")
        .replace(/[-–—](?:tenoke|rune|codex|skidrow|flt|plaza|razor1911|goldberg|p2p)$/u,"")
        .replace(/\s+\+\s*(?:all\s+|\d+\s*)?(?:dlcs?|extras|bonus content|soundtrack|online(?: fix)?|multiplayer)\b[^)\]]*$/u,"")
        .replace(/[\s._–—-]+(?:(?:build|patch|version|update|hotfix)[ ._#:-]*\d+|v[ .]*\d+|\d+\.\d+)(?:[._-]\d+)*(?:[a-z]\d*)?(?:[ ._-]+(?:beta|alpha|early access))?$/u,"")
        .replace(/[\s._–—:-]+(?:(?:digital[ ._]+)?(?:deluxe|ultimate|standard|gold|complete|goty|game of the year)[ ._]+edition|multi\d+|early[ ._]+access|(?:fitgirl|dodi)[ ._-]+repack)$/u,"")
        .replace(/[\s:–—-]+$/u,"");
    } while (previous !== value);
    const key = words(value) || original;
    return key.replace(/ ([ivx]+)$/u,(suffix,n)=>legacyRoman.has(n)?" "+legacyRoman.get(n):suffix);
  }

