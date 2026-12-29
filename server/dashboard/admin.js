"use strict";
const $ = id => document.getElementById(id);
let token = "", catalog = [], allowedOrigins = [], timer, busy = false, editor = null, saving = false, uploadRequest = null, desktop = null;
const labels = { available: "Disponible", onDemand: "Import distant", missing: "Absent", queued: "En attente", preparing: "Préparation", ready: "Prêt", failed: "Échec", cancelled: "Annulé", sending: "Envoi au client", sent: "Envoyé", interrupted: "Envoi interrompu" };
function size(bytes) { if (bytes == null) return "—"; if (bytes < 1024) return bytes + " o"; const i = Math.min(4, Math.floor(Math.log(bytes) / Math.log(1024))); return (bytes / 1024 ** i).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " " + ["o","Kio","Mio","Gio","Tio"][i]; }
async function request(path, method = "GET", data) {
  const response = await fetch(path, { method, headers: { Authorization: "Bearer " + token, ...(data === undefined ? {} : { "Content-Type": "application/json" }) }, body: data === undefined ? undefined : JSON.stringify(data), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(path.endsWith("/sources")?60000:15000) });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Erreur serveur");
  return result;
}
function cell(row, value) { const td = row.insertCell(); if (value instanceof Node) td.append(value); else td.textContent = value; return td; }
function badge(state) { const node = document.createElement("span"); node.className = "status " + state; node.textContent = labels[state] || state; return node; }
function empty(body, count, value) { const row = body.insertRow(), td = cell(row, value); td.colSpan = count; }
function renderGames() {
  const body = $("games"); body.replaceChildren();
  const search = $("filter").value.trim().toLocaleLowerCase();
  const visible = catalog.filter(g => [g.title,g.fileName,g.indexName,g.platform,...(g.categories||[])].join(" ").toLocaleLowerCase().includes(search));
  for (const game of visible) {
    const row = body.insertRow(), first = cell(row, game.title), small = document.createElement("small");
    small.textContent = [game.fileName,game.indexName,game.version,...(game.categories||[])].filter(Boolean).join(" · "); first.append(small);
    cell(row, size(game.bytes)); cell(row, game.steamAppId || "—"); cell(row, badge(game.state));
    const action = cell(row, "");
    if (game.indexName) {action.textContent=game.state==="missing"?"Fiche seule":"Source synchronisée"; continue;}
    if(game.imported){ action.textContent="Importé"; continue; }
    if (game.discovered) { if (!action.children.length) action.textContent="Détecté automatiquement"; continue; }
    const edit = document.createElement("button"); edit.type = "button"; edit.className = "secondary action-button"; edit.textContent = "Modifier";
    edit.addEventListener("click", async () => {
      edit.disabled = true;
      try { const result = await request("/ark/v1/admin/games/" + encodeURIComponent(game.id)); if (token) openEditor(result.game); }
      catch (error) { $("error").textContent = error.message; }
      finally { edit.disabled = false; }
    });
    action.append(edit);
  }
  if (!visible.length) empty(body, 5, "Aucun jeu dans le catalogue. Utilise « Ajouter un jeu ».");
}
function renderJobs(jobs) {
  const body = $("jobs"); body.replaceChildren();
  for (const job of jobs) {
    const row = body.insertRow(); cell(row, job.title); cell(row, job.username); cell(row, badge(job.transferState || job.state));
    const progress = cell(row, job.total ? size(job.transferState ? job.transferredBytes : job.bytes) + " / " + size(job.total) : "—");
    if (job.error) { const small = document.createElement("small"); small.textContent = job.error; progress.append(small); }
    const action = cell(row, "");
    if (["queued","preparing"].includes(job.state)) {
      const button = document.createElement("button"); button.className = "secondary"; button.textContent = "Annuler";
      button.addEventListener("click", async () => { button.disabled = true; try { await request("/ark/v1/admin/jobs/" + job.id, "DELETE"); await refresh(); } catch (e) { $("error").textContent = e.message; button.disabled = false; } });
      action.append(button);
    }
  }
  if (!jobs.length) empty(body, 5, "Aucune demande client.");
}
async function refresh() {
  if (!token || busy) return;
  busy = true;
  const currentToken = token;
  try {
    const data = await request("/ark/v1/admin/catalog");
    if (token !== currentToken) return;
    catalog = data.games;
    allowedOrigins = data.importOrigins || [];
    $("available").textContent = data.games.filter(g => g.state === "available").length;
    const stats=data.sourceStats;
    $("ondemand").textContent=stats.total.toLocaleString("fr-FR");
    const rows=$("index-rows");
    rows.replaceChildren();
    const activeSources=stats.sources.filter(s=>s.active);
    const count=activeSources.reduce((n,s)=>n+s.count,0);
    $("index-totals").textContent=activeSources.length+" sources actives · "+count.toLocaleString("fr-FR")+" entrées · "+stats.total.toLocaleString("fr-FR")+" jeux après regroupement par titre";
    if(stats.linker)$("linker-status").textContent=stats.linker.games+" fiches IGDB · "+stats.linker.linked+"/"+stats.linker.references+" références liées";
    for(const s of stats.sources){
      const row=rows.insertRow();
      cell(row,s.name+(s.error?" · "+s.error:""));cell(row,s.count.toLocaleString("fr-FR")+(s.skipped?" · "+s.skipped+" ignorées":""));cell(row,s.active?s.ready:"Désactivée");cell(row,new Date(s.updated).toLocaleString("fr-FR"));
    }
    if(!stats.sources.length)empty(rows,4,"Aucune source ajoutée.");
    $("active").textContent = data.jobs.filter(j => ["queued","preparing"].includes(j.state) || j.transferState === "sending").length;
    await refreshIndex();
    renderGames(); renderJobs(data.jobs); $("error").textContent = ""; $("connection").textContent = data.scanning ? "Analyse en cours…" : "Connecté";
    $("login").hidden = true; $("dashboard").hidden = false; $("token").value = "";
  } catch (e) {
    if (token !== currentToken) return;
    if ($("dashboard").hidden) { $("login-error").textContent = e.message; token = ""; }
    else { $("error").textContent = e.message; $("connection").textContent = "Connexion interrompue"; }
  } finally { busy = false; }
}
async function signIn(value) {
  token = value; $("login-error").textContent = "";
  await refresh();
  if (token) {
    clearInterval(timer); timer = setInterval(refresh, 3000);
    await loadSettings();
    await igdbStatus();
  }
}
$("login-form").addEventListener("submit", e => { e.preventDefault(); signIn($("token").value); });
$("logout").addEventListener("click", () => { clearInterval(timer); $("lookup-result").replaceChildren(); $("igdb-form").reset(); $("igdb-results").replaceChildren(); $("sources-dialog").close(); sourceList=[]; directoryList=[]; token = ""; if (uploadRequest) uploadRequest.abort(); closeEditor(true); catalog = []; $("games").replaceChildren(); $("jobs").replaceChildren(); $("dashboard").hidden = true; $("login").hidden = false; $("connection").textContent = "Non connecté"; });
$("refresh").addEventListener("click", refresh);
$("filter").addEventListener("input", renderGames);

function toggleSource() {
  const enabled = $("game-remote").checked;
  $("source-fields").hidden = !enabled;
  for (const id of ["source-url","source-size","source-hash"]) $(id).required = enabled;
}
function openEditor(game = null) {
  if (saving || !token) return;
  editor = game;
  $("game-form").reset();
  $("editor-title").textContent = game ? "Modifier le jeu" : "Ajouter un jeu";
  $("editor-subtitle").textContent = game ? "Les modifications sont enregistrées sur le serveur." : "Choisis une archive ou un fichier déjà disponible.";
  $("game-title").value = game?.title || "";
  $("game-platform").value = game?.platform || "";
  $("game-steam").value = game?.steamAppId || "";
  $("game-description").value = game?.description || "";
  $("game-file").value = game?.fileName || "";
  $("game-remote").checked = Boolean(game?.source);
  $("source-url").value = game?.source?.url || "";
  $("source-size").value = game?.source?.bytes || "";
  $("source-hash").value = game?.source?.sha256 || "";
  $("source-origins").textContent = allowedOrigins.length ? "Origines autorisées : " + allowedOrigins.join(", ") : "Aucune origine HTTPS configurée. Configure-les d’abord dans le serveur.";
  const list = $("package-files"); list.replaceChildren();
  for (const item of catalog) {
    if (item.discovered) continue;
    if (item.state !== "available" && item.id !== game?.id) continue;
    const option = document.createElement("option"); option.value = item.fileName; list.append(option);
  }
  $("editor-error").textContent = ""; $("upload-progress").hidden = true; $("upload-bar").value = 0;
  toggleSource();
  if (!$("game-editor").open) $("game-editor").showModal();
  $("game-title").focus();
}
function closeEditor(force = false) {
  if (saving && !force) {
    if (uploadRequest) uploadRequest.abort();
    return;
  }
  if ($("game-editor").open) $("game-editor").close();
  $("game-form").reset(); editor = null;
}
function upload(file, name) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    uploadRequest = xhr;
    xhr.open("PUT", "/ark/v1/admin/files/" + encodeURIComponent(name));
    xhr.setRequestHeader("Authorization", "Bearer " + token);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = event => {
      const percent = event.lengthComputable ? Math.min(100, Math.round(event.loaded * 100 / event.total)) : 0;
      $("upload-bar").value = percent; $("upload-percent").textContent = percent + " %";
      $("upload-status").textContent = size(event.loaded) + " / " + size(file.size);
    };
    xhr.onload = () => {
      uploadRequest = null;
      let result;
      try { result = JSON.parse(xhr.responseText); } catch { reject(Error("Le serveur n’a pas confirmé le transfert.")); return; }
      if (xhr.status === 201) resolve(result);
      else reject(Error(result.error || "Échec de l’envoi."));
    };
    xhr.onerror = () => { uploadRequest = null; reject(Error("Connexion interrompue pendant l’envoi.")); };
    xhr.onabort = () => { uploadRequest = null; reject(Error("Envoi annulé.")); };
    xhr.send(file);
  });
}
function setSaving(value) {
  saving = value;
  for (const node of $("game-form").querySelectorAll("input,textarea,button")) {
    if (node.id !== "cancel-editor" && node.id !== "close-editor") node.disabled = value;
  }
  $("cancel-editor").textContent = value ? "Annuler l’envoi" : "Annuler";
}
$("add-game").addEventListener("click", () => openEditor());
$("game-remote").addEventListener("change", toggleSource);
$("game-upload").addEventListener("change", () => {
  const file = $("game-upload").files[0];
  if (!file) return;
  $("game-file").value = file.name;
  if (!$("game-title").value.trim()) $("game-title").value = file.name.replace(/\.(tar\.gz|[^.]+)$/i, "");
});
$("cancel-editor").addEventListener("click", () => closeEditor());
$("close-editor").addEventListener("click", () => closeEditor());
$("game-editor").addEventListener("cancel", event => { event.preventDefault(); closeEditor(); });
$("game-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (saving || !token || !$("game-form").reportValidity()) return;
  const sessionToken = token;
  const file = $("game-upload").files[0];
  const game = { title: $("game-title").value.trim(), fileName: $("game-file").value.trim(),
    platform: $("game-platform").value.trim(), description: $("game-description").value,
    steamAppId: $("game-steam").value ? Number($("game-steam").value) : null,
    source: $("game-remote").checked ? { url: $("source-url").value.trim(), bytes: Number($("source-size").value), sha256: $("source-hash").value.trim() } : null,
    ...(editor ? { revision: editor.revision } : {}) };
  const id = editor?.id;
  $("editor-error").textContent = "";
  setSaving(true);
  let uploaded = false;
  try {
    if (file) {
      $("upload-progress").hidden = false; $("upload-bar").value = 0; $("upload-percent").textContent = "0 %";
      $("upload-status").textContent = "Envoi de " + file.name + "…";
      await upload(file, game.fileName);
      uploaded = true; $("game-upload").value = ""; $("upload-bar").value = 100;
      $("upload-status").textContent = "Archive reçue. Enregistrement du jeu…";
    }
    if (token !== sessionToken) throw Error("Session fermée.");
    await request(id ? "/ark/v1/admin/games/" + encodeURIComponent(id) : "/ark/v1/admin/games", id ? "PUT" : "POST", game);
    if (token === sessionToken) { setSaving(false); closeEditor(); await refresh(); $("settings-message").textContent = "Jeu enregistré."; }
  } catch (error) {
    if (token === sessionToken) {
      $("editor-error").textContent = error.message + (uploaded ? " L’archive est déjà sur le serveur ; elle ne sera pas renvoyée si tu réessaies." : "");
      if (uploaded) $("upload-status").textContent = "Archive reçue.";
      await refresh();
    }
  } finally { setSaving(false); }
});
let lanEnabled = false;
async function loadNetwork() {
  const network = await window.arkServerDesktop.network();
  lanEnabled = network.enabled;
  $("client-connection").hidden = false;
  $("lan-state").textContent = lanEnabled ? "Activé · HTTP" : "PC uniquement";
  $("lan-state").className = "status " + (lanEnabled ? "available" : "");
  $("toggle-lan").textContent = lanEnabled ? "Désactiver le réseau local" : "Activer le réseau local";
  $("toggle-lan").className = lanEnabled ? "secondary" : "";
  $("lan-description").textContent = lanEnabled
    ? "Sur le Mac, ouvre Services, colle une de ces adresses et clique sur Tester et connecter."
    : "Active le réseau local pour connecter ton Mac directement, sans tunnel ni certificat.";
  $("refresh-addresses").hidden = !lanEnabled;
  const list = $("lan-addresses"); list.replaceChildren();
  if (!lanEnabled) return;
  if (!network.addresses.length) {
    const empty = document.createElement("p"); empty.textContent = "Aucune adresse IPv4 privée détectée. Vérifie le Wi-Fi ou Ethernet, puis actualise."; list.append(empty);
  }
  for (const address of network.addresses) {
    const row = document.createElement("div"); row.className = "connection-address";
    const text = document.createElement("div");
    const label = document.createElement("small"); label.textContent = address.name;
    const url = document.createElement("code"); url.textContent = address.url;
    text.append(label, url);
    const copy = document.createElement("button"); copy.type = "button"; copy.className = "secondary"; copy.textContent = "Copier";
    copy.addEventListener("click", async () => {
      try { await window.arkServerDesktop.copyAddress(address.url); $("lan-message").textContent = "Adresse copiée : " + address.url; }
      catch (error) { $("lan-message").textContent = error.message; }
    });
    row.append(text, copy); list.append(row);
  }
}
$("toggle-lan").addEventListener("click", async () => {
  $("toggle-lan").disabled = true;
  try { await window.arkServerDesktop.setLan(!lanEnabled); }
  catch (error) { $("lan-message").textContent = error.message; }
  finally { $("toggle-lan").disabled = false; }
});
$("refresh-addresses").addEventListener("click", async () => {
  try { await loadNetwork(); $("lan-message").textContent = "Adresses actualisées."; }
  catch (error) { $("lan-message").textContent = error.message; }
});
async function loadSettings() {
  try {
    const settings = await request("/ark/v1/admin/settings");
    $("release-tag").textContent = settings.releaseTag === "dev" ? "" : settings.releaseTag;
    $("server-settings").hidden = !desktop && !settings.canChangeRegistration;
    $("registration-settings").hidden = !settings.canChangeRegistration;
    $("allow-registration").checked = settings.registrationEnabled;
    if (desktop) {
      $("storage-settings").hidden = false;
      $("desktop-network").hidden = false;
      $("desktop-info").textContent = "Serveur local : " + location.origin + ". L’application reste active tant que le serveur tourne.";
      $("storage-path").textContent = desktop.gamesDir;
      $("extra-storage").replaceChildren();
      for (const dir of desktop.additionalGamesDirs || []) {
        const row = document.createElement("p"); row.className="path"; row.textContent=dir+" ";
        const btn = document.createElement("button"); btn.type="button"; btn.className="secondary"; btn.textContent="Retirer";
        btn.addEventListener("click", async()=>{try{await window.arkServerDesktop.removeStorage(dir)}catch(e){$("settings-message").textContent=e.message}});
        row.append(btn); $("extra-storage").append(row);
      }
      $("import-origins").value = desktop.importOrigins.join("\n");
      await loadNetwork();
    }
  } catch (error) { $("settings-message").textContent = error.message; }
}
$("allow-registration").addEventListener("change", async () => {
  const checked = $("allow-registration").checked;
  $("allow-registration").disabled = true;
  try { await request("/ark/v1/admin/settings", "PUT", { registrationEnabled: checked }); $("settings-message").textContent = "Préférence enregistrée."; }
  catch (error) { $("allow-registration").checked = !checked; $("settings-message").textContent = error.message; }
  finally { $("allow-registration").disabled = false; }
});
async function connectDesktop() {
  try { desktop = await window.arkServerDesktop.session(); if (desktop) await signIn(desktop.token); }
  catch (error) { $("login-error").textContent = error.message; }
}
$("open-storage").addEventListener("click", async () => { try { await window.arkServerDesktop.openStorage(); } catch (error) { $("settings-message").textContent = error.message; } });
$("add-storage").addEventListener("click", async () => {
  const status=$("folder-status");
  $("add-storage").disabled=true;
  status.textContent="Sélection et analyse du dossier…";
  try {
    const added=await window.arkServerDesktop.addStorage();
    if (!added) { status.textContent="Ajout annulé."; return; }
    desktop=await window.arkServerDesktop.session();
    await loadSettings(); await refresh();
    status.textContent=added.directory+" · "+added.count+" jeu(x) détecté(s)";
  } catch(error) { status.textContent=error.message; }
  finally { $("add-storage").disabled=false; }
});
$("pick-storage").addEventListener("click", async () => { try { await window.arkServerDesktop.pickStorage(); } catch (error) { $("settings-message").textContent = error.message; } });
$("save-origins").addEventListener("click", async () => { try { await window.arkServerDesktop.saveOrigins($("import-origins").value.split(/\r?\n/).map(x => x.trim()).filter(Boolean)); } catch (error) { $("settings-message").textContent = error.message; } });
$("copy-admin").addEventListener("click", async () => { try { await window.arkServerDesktop.copyAdmin(); $("settings-message").textContent = "Clé admin copiée."; } catch (error) { $("settings-message").textContent = error.message; } });
$("local-signin").addEventListener("click", connectDesktop);
if (window.arkServerDesktop) { $("local-signin").hidden = false; connectDesktop(); }

let sourceList=[], directoryList=[], sourceBusy=false;
function renderSources(){
  const grid=$("sources-grid");
  grid.replaceChildren();
  const search=$("sources-filter").value.toLowerCase().trim();
  const added=new Set(sourceList.map(s=>s.url));
  const sort=$("sources-sort").value;
  const items=[...sourceList.map(s=>{const d=directoryList.find(x=>x.url===s.url);return d?{...s,...d,ready:s.ready,count:s.count,hosts:d.hosts.length?d.hosts:s.hosts,categories:s.categories,platforms:s.platforms}:s;}),...directoryList.filter(x=>!added.has(x.url))];
  if(sort)items.sort((a,b)=>sort==="created"?(b.created||"").localeCompare(a.created||""):(b[sort]??-1)-(a[sort]??-1));
  for(const s of items){
    if($("sources-status").value&&!s.statuses?.includes($("sources-status").value))continue;
    const active=added.has(s.url);
    const tags=[...(s.categories||[]),...(s.platforms||[]),...(s.hosts||[]),...(s.statuses||[])];
    if(![s.name,s.url,s.description,...tags].join(" ").toLowerCase().includes(search))continue;
    const card=document.createElement("article");
    grid.append(card);
    function line(tag,txt){
      const el=document.createElement(tag);el.textContent=txt;card.append(el);return el;
    }
    line("h3",s.name);
    line("small",new URL(s.url).hostname+" · "+(active?"Ajoutée":"Répertoire")).title=s.url;
    if(s.description)line("p",s.description);
    line("p",[s.trusted?"Badge Trusted déclaré":null,s.rating!=null?s.rating+"/5"+(s.votes!=null?" ("+s.votes+" avis)":""):"Non évaluée",
      s.count!=null?s.count+" entrées":null,active?s.ready+" importables":null].filter(Boolean).join(" · "));
    if(tags.length)line("p",tags.join(" · "));
    if(s.created)line("p","Ajout au répertoire · "+s.created);
    if(s.installs!=null||s.copies!=null)line("p",[s.installs!=null?s.installs+" installations":null,s.copies!=null?s.copies+" copies":null].filter(Boolean).join(" · "));
    if(active)line("p","Synchronisée le "+new Date(s.updated).toLocaleString("fr-FR"));
    if(s.error||(!s.id&&s.enabled===false))line("p",s.error||"Origine HTTPS à autoriser dans Configuration").className="source-error";
    const actions=line("div","");actions.className="actions";
    for(const op of active?["sync","remove"]:["sync"]){
      const button=document.createElement("button");
      button.textContent=op==="remove"?"Retirer":active?"Synchroniser":"+ Ajouter";
      if(op==="remove")button.className="secondary";
      button.disabled=sourceBusy||(!s.id&&s.enabled===false);
      button.onclick=()=>sourceAction(!active&&s.id?"subscribe":op,s.url);
      actions.append(button);
    }
  }
  if(!grid.children.length)grid.textContent=search?"Aucune source correspondante.":"Aucune source. Ouvre un répertoire ou ajoute ton premier index.";
}
async function sourceAction(op,url){
  if(sourceBusy)return;
  sourceBusy=true;
  const session=token;
  $("sources-message").textContent="Chargement…";
  renderSources();
  try{
    const result=await request("/ark/v1/admin/sources","POST",{op,url});
    if(session!==token)return;
    if(result.directory){
      directoryList=result.directory;
      if(op!=="hydra"){if(!new URL(url).search)localStorage.setItem("ark-directory",url);else localStorage.removeItem("ark-directory");}
    }else sourceList=result.sources;
    const select=$("sources-status");
    select.replaceChildren(new Option("Tous les statuts",""));
    for(const label of new Set(directoryList.flatMap(x=>x.statuses||[])))select.add(new Option(label,label));
    $("sources-message").textContent=(result.stale?"Dernière copie disponible · ":"")+sourceList.length+" ajoutée(s) · "+directoryList.length+" dans le répertoire · Actualisation toutes les 6 h";
    if(["remove","sync","subscribe"].includes(op))await refresh();
  }catch(e){$("sources-message").textContent=e.message;}
  finally{sourceBusy=false;renderSources();}
}
async function igdbStatus(){
  try{const r=await request("/ark/v1/admin/sources","POST",{op:"igdbStatus"});$("igdb-status").textContent=r.configured?"IGDB configuré":"IGDB non connecté";}catch(e){$("igdb-status").textContent=e.message;}
}
$("igdb-form").onsubmit=async e=>{
  e.preventDefault();const button=e.target.querySelector("button");button.disabled=true;
  try{await request("/ark/v1/admin/sources","POST",{op:"igdbSave",clientId:$("igdb-client-id").value,clientSecret:$("igdb-secret").value});$("igdb-form").reset();$("igdb-status").textContent="Connexion vérifiée";}
  catch(error){$("igdb-status").textContent=error.message;}finally{button.disabled=false;}
};
$("igdb-clear").onclick=async()=>{try{await request("/ark/v1/admin/sources","POST",{op:"igdbClear"});await igdbStatus();$("igdb-results").replaceChildren();}catch(e){$("igdb-status").textContent=e.message;}};
let indexStatus=null, indexActionBusy=false, reviewOffset=0, reviewVisible=false;
const sourceApi=(op,extra={})=>request("/ark/v1/admin/sources","POST",{op,...extra});
function renderIndex(r){
  indexStatus=r;
  $("igdb-index-progress").max=Math.max(1,r.total);
  $("igdb-index-progress").value=r.processed;
  const phases={paused:"En pause",disconnected:"IGDB non connecté",retrying:"Reprise automatique",running:"Indexation en arrière-plan",complete:"Indexation terminée · surveillance des nouvelles références"};
  $("igdb-index-status").textContent=phases[r.phase]+" · "+r.processed+"/"+r.total+" références traitées · "+r.linked+" liées · "+r.ambiguous+" ambiguës · "+r.unmatched+" sans résultat · "+r.pending+" en attente"+(r.currentTitle?" · "+r.currentTitle:"")+(r.phase==="retrying"?" · "+new Date(r.retryAt).toLocaleTimeString("fr-FR"):"");
  $("igdb-autolink").disabled=indexActionBusy||r.enabled;
  $("igdb-pause").disabled=indexActionBusy||!r.enabled;
  $("igdb-retry").disabled=indexActionBusy||!(r.ambiguous+r.unmatched);
}
async function refreshIndex(){try{const session=token,r=await sourceApi("igdbIndexStatus");if(session===token)renderIndex(r);}catch(e){$("igdb-index-status").textContent=e.message;}}
async function indexAction(op){
  if(indexActionBusy)return;
  indexActionBusy=true;
  try{renderIndex(await sourceApi(op));if(reviewVisible)await loadReview(0);}
  catch(e){$("igdb-index-status").textContent=e.message;}
  finally{indexActionBusy=false;if(indexStatus)renderIndex(indexStatus);}
}
$("igdb-autolink").onclick=()=>indexAction("igdbIndexStart");
$("igdb-pause").onclick=()=>indexAction("igdbIndexPause");
$("igdb-retry").onclick=()=>indexAction("igdbIndexRetry");
async function loadReview(offset){
  const out=$("igdb-review-results");
  reviewVisible=true;
  try{
    const r=await sourceApi("igdbReview",{offset});reviewOffset=r.offset;
    if(r.offset>0&&!r.items.length)return loadReview(Math.max(0,r.offset-50));
    out.replaceChildren();
    const label=document.createElement("p");label.textContent=r.total?r.total+" références à vérifier · "+(r.offset+1)+"–"+(r.offset+r.items.length):"Aucune association à vérifier.";out.append(label);
    $("igdb-prev").hidden=r.offset===0;$("igdb-next").hidden=r.offset+r.items.length>=r.total;
    for(const item of r.items){
      const line=document.createElement("p");line.textContent=item.title+" · "+item.ref.slice(0,8)+" · "+(item.status==="ambiguous"?"Ambiguë":"Sans résultat")+" ";
      const select=document.createElement("select");select.setAttribute("aria-label","Choisir une fiche IGDB");select.add(new Option("Sélectionner un jeu",""));
      for(const c of item.candidates)select.add(new Option(c.title+" · "+c.id,c.id));
      const button=document.createElement("button");button.textContent="Confirmer";button.disabled=true;select.onchange=()=>button.disabled=!select.value;
      button.onclick=async()=>{button.disabled=true;try{await sourceApi("linkerLink",{ref:item.ref,igdbId:Number(select.value)});await loadReview(reviewOffset);await refreshIndex();}catch(e){label.textContent=e.message;button.disabled=false;}};
      if(item.candidates.length)line.append(select,button);
      const manual=document.createElement("button");manual.textContent="Recherche manuelle";manual.onclick=()=>{$("igdb-query").value=item.title;$("lookup-title").value=item.title;$("igdb-search-form").requestSubmit();$("lookup-form").requestSubmit();};line.append(" ",manual);out.append(line);
    }
  }catch(e){out.textContent=e.message;}
}
$("igdb-review").onclick=()=>loadReview(0);
$("igdb-prev").onclick=()=>loadReview(Math.max(0,reviewOffset-50));
$("igdb-next").onclick=()=>loadReview(reviewOffset+50);
$("linker-export").onclick=async()=>{
  const button=$("linker-export");button.disabled=true;
  try{const data=await sourceApi("linkerExport"),url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="igdb-mappings.json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  catch(e){$("igdb-index-status").textContent=e.message;}finally{button.disabled=false;}
};
$("igdb-search-form").onsubmit=async e=>{
  e.preventDefault();const out=$("igdb-results"),button=e.target.querySelector("button");button.disabled=true;out.textContent="Recherche…";
  try{
    const {games}=await request("/ark/v1/admin/sources","POST",{op:"igdbSearch",title:$("igdb-query").value});
    out.replaceChildren();
    if(!games.length)out.textContent="Aucun jeu trouvé.";
    for(const g of games){
      const line=document.createElement("p");line.textContent=g.name+" · IGDB "+g.id+" ";
      const add=document.createElement("button");add.textContent="Importer la fiche";
      add.onclick=async()=>{add.disabled=true;try{const r=await request("/ark/v1/admin/sources","POST",{op:"linkerImport",games:[g]});add.textContent="Importée";$("linker-status").textContent=r.linked+"/"+r.references+" références liées";await refresh();}catch(e){add.disabled=false;out.append(document.createTextNode(e.message));}};
      line.append(add);out.append(line);
    }
  }catch(e){out.textContent=e.message;}finally{button.disabled=false;}
};
$("linker-import").onclick=async()=>{
  const file=$("linker-file").files[0], msg=$("igdb-index-status"), button=$("linker-import");
  if(!file||file.size>128*1024*1024){msg.textContent="Sélectionne un export JSON de 128 Mio maximum.";return;}
  button.disabled=true;let imported=0;
  try{
    const doc=JSON.parse(await file.text());
    if(doc?.format==="arkv2-igdb-mappings"){
      if(doc.version!==1||!["games","links","results"].every(k=>Array.isArray(doc[k])))throw Error("Sauvegarde invalide.");
      const wasEnabled=(await sourceApi("igdbIndexStatus")).enabled;
      await sourceApi("igdbIndexPause");
      for(const kind of ["games","results","links"])for(let i=0;i<doc[kind].length;i+=50){
        const result=await sourceApi("linkerImportBackup",{format:doc.format,version:doc.version,kind,rows:doc[kind].slice(i,i+50)});
        imported+=result.imported;msg.textContent=imported+" entrées restaurées…";
      }
      if(wasEnabled)await sourceApi("igdbIndexStart");
    }else{
      const rows=Array.isArray(doc)?doc:doc?.games;
      if(!Array.isArray(rows)||!rows.length)throw Error("Liste de jeux JSON attendue.");
      for(let i=0;i<rows.length;i+=50){const r=await sourceApi("linkerImport",{games:rows.slice(i,i+50)});imported+=r.imported;}
    }
    await refresh();$("linker-status").textContent=imported+" entrées importées.";
    if(reviewVisible)await loadReview(0);
  }catch(e){$("linker-status").textContent=imported+" entrées importées · "+e.message;}
  finally{button.disabled=false;}
};
$("lookup-form").onsubmit=async event=>{
  event.preventDefault();
  const output=$("lookup-result"), current=token;
  const button=event.target.querySelector("button");
  button.disabled=true;
  output.textContent="Recherche dans les index…";
  try{
    const {results}=await request("/ark/v1/admin/sources","POST",{
      op:"search",title:$("lookup-title").value,steamAppId:$("lookup-steam").value
    });
    if(current!==token)return;
    const states={inactive:"Source désactivée",related:"Titre proche ou Steam ID différent, non sélectionné",
      ready:"Importable",unsupported:"Référencé sans archive HTTPS autorisée avec taille et SHA-256"};
    output.replaceChildren();
    if(!results.length)output.textContent="Aucune entrée trouvée. Essaie un mot du titre ou actualise les sources.";
    for(const r of results){
      const line=document.createElement("p");
      line.textContent=[r.name,r.title,r.steamAppId?"Steam "+r.steamAppId:"",states[r.status]].filter(Boolean).join(" · ");
      const link=document.createElement("span");
      link.textContent=r.link?" · IGDB "+r.link.id+" : "+r.link.title+" ("+r.link.method+")":" · Non lié";
      line.append(link);
      const edit=document.createElement("button"); edit.type="button";edit.textContent="Lier / corriger";
      edit.onclick=async()=>{
        const id=prompt("ID IGDB présent dans la base :",r.link?.id||"");if(!id)return;
        try{await request("/ark/v1/admin/sources","POST",{op:"linkerLink",ref:r.ref,igdbId:Number(id)});$("lookup-form").requestSubmit();}
        catch(e){output.append(document.createTextNode(e.message));}
      };line.append(" ",edit);
      if(["manual","imported"].includes(r.link?.method)){
        const reset=document.createElement("button");reset.type="button";reset.textContent="Auto";
        reset.onclick=async()=>{try{await request("/ark/v1/admin/sources","POST",{op:"linkerClear",ref:r.ref});$("lookup-form").requestSubmit();}catch(e){output.append(document.createTextNode(e.message));}};
        line.append(" ",reset);
      }
      output.append(line);
    }
    if(results.length===30)output.append("Affichage limité à 30 résultats.");
  }catch(e){if(current===token)output.textContent=e.message;}
  finally{button.disabled=false;}
};
$("browse-sources").onclick=async()=>{
  $("sources-dialog").showModal();
  $("directory-origins").textContent="Origines autorisées : "+(allowedOrigins.join(", ")||"aucune — ajoute une origine dans Configuration du serveur.");
  $("sources-filter").value="";
  $("directory-url").value=localStorage.getItem("ark-directory")||"";
  await sourceAction("list");
  if(token&&$("sources-dialog").open)await sourceAction("hydra");
};
$("sources-close").onclick=()=>$("sources-dialog").close();
$("sources-filter").oninput=renderSources;
$("sources-add").onclick=()=>sourceAction("sync",$("directory-url").value.trim());
$("sources-browse").onclick=()=>sourceAction("browse",$("directory-url").value.trim());

$("hydra-open").onclick=()=>sourceAction("hydra");
$("sources-mine").onclick=()=>{if(!sourceBusy){directoryList=[];sourceAction("list");}};
$("sources-sort").onchange=renderSources;
$("sources-status").onchange=renderSources;
