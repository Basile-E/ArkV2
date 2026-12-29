"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, Tray, Menu, nativeImage } = require("electron");
const { createServer } = require("../server.cjs");
const { lanAddresses } = require("../network.cjs");
const { loadConfig, saveConfig, normalizeOrigins } = require("./config.cjs");
const version = require("../version.json");
const smoke = process.argv.includes("--ark-server-smoke");
const root = smoke
  ? (process.env.ARKV2_SERVER_SMOKE_PROFILE ? path.resolve(process.env.ARKV2_SERVER_SMOKE_PROFILE) : fs.mkdtempSync(path.join(require("node:os").tmpdir(),"ark-server-smoke-")))
  : path.join(app.getPath("appData"), "ArkV2 Server");
fs.mkdirSync(root, { recursive: true, mode: 0o700 });
app.setName("ArkV2 Server");
app.setPath("userData", root);
let server, win, tray, config, origin, quitting = false;
if (!smoke && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => { if (win) { win.show(); win.focus(); } });
  app.on("activate", () => { if (win) { win.show(); win.focus(); } });
  app.whenReady().then(start).catch(error => {
    if (smoke) finishSmoke(false, error.message);
    else { dialog.showErrorBox("ArkV2 Server", error.message); app.quit(); }
  });
}
function trusted(event) {
  const frame = event.senderFrame;
  if (!win || event.sender !== win.webContents || !frame || frame !== win.webContents.mainFrame || frame.url !== origin + "/admin")
    throw Error("Untrusted server administration window.");
}
function networkInfo() { return { enabled: config.lanEnabled, addresses: lanAddresses(server.address().port) }; }
function registerIpc() {
  const guard = (channel, handler) => ipcMain.handle(channel, (event, ...args) => { trusted(event); return handler(...args); });
  guard("ark-server-desktop-session", () => ({ token: config.adminToken, gamesDir: config.gamesDir, additionalGamesDirs: config.additionalGamesDirs, importOrigins: config.importOrigins }));
  guard("ark-server-desktop-network", networkInfo);
  guard("ark-server-desktop-copy-address", value => {
    if (!config.lanEnabled || !networkInfo().addresses.some(address => address.url === value))
      throw Error("Adresse réseau indisponible. Actualise les adresses.");
    clipboard.writeText(value);
  });
  guard("ark-server-desktop-lan", async enabled => {
    if (typeof enabled !== "boolean") throw Error("Mode réseau invalide.");
    if (enabled === config.lanEnabled) return false;
    const answer = await dialog.showMessageBox(win, {
      type: "warning", buttons: ["Annuler", enabled ? "Activer et redémarrer" : "Désactiver et redémarrer"],
      defaultId: 0, cancelId: 0, title: "Réseau local",
      message: enabled ? "Autoriser les clients ArkV2 de ton réseau local ?" : "Limiter le serveur à ce PC ?",
      detail: enabled
        ? "Le trafic HTTP (mots de passe et jeux compris) n’est pas chiffré. Utilise uniquement un réseau privé de confiance. L’administration reste locale. Les transferts actifs seront interrompus."
        : "Les clients du réseau local ne pourront plus se connecter. Les transferts actifs seront interrompus."
    });
    if (answer.response !== 1) return false;
    const next = { ...config, lanEnabled: enabled };
    saveConfig(root, next); config = next; restart(); return true;
  });
  guard("ark-server-desktop-open-storage", async () => {
    const error = await shell.openPath(config.gamesDir);
    if (error) throw Error(error);
  });
  guard("ark-server-desktop-copy-admin", () => clipboard.writeText(config.adminToken));
  guard("ark-server-desktop-pick-storage", async () => {
    const selected = await dialog.showOpenDialog(win, { title: "Dossier de stockage des jeux", defaultPath: config.gamesDir, properties: ["openDirectory","createDirectory"] });
    if (selected.canceled || !selected.filePaths[0]) return false;
    const directory = fs.realpathSync(selected.filePaths[0]);
    if (directory === fs.realpathSync(config.gamesDir)) return false;
    const publicRoot = fs.realpathSync(path.join(root, "public"));
    const databaseRoot = fs.realpathSync(path.join(root, "data"));
    const within = (value, base) => {
      const relative = path.relative(base, value);
      return relative === "" || (!relative.startsWith(".."+path.sep) && relative !== ".." && !path.isAbsolute(relative));
    };
    if (config.additionalGamesDirs.some(dir => within(directory,dir) || within(dir,directory)) || within(directory, publicRoot) || within(publicRoot, directory) || within(directory, databaseRoot) || within(databaseRoot, directory))
      throw Error("Choisis un dossier de jeux séparé des données privées et publiques du serveur.");
    const answer = await dialog.showMessageBox(win, { type:"warning", buttons:["Annuler","Changer et redémarrer"], defaultId:0, cancelId:0,
      title:"Changer de dossier", message:"Redémarrer le serveur avec ce dossier ?", detail:"Les anciennes archives restent dans leur dossier actuel. Les transferts actifs seront interrompus." });
    if (answer.response !== 1) return false;
    const next = { ...config, gamesDir: directory }; saveConfig(root, next); config = next;
    restart(); return true;
  });
  guard("ark-server-desktop-add-storage", async () => {
    const picked = await dialog.showOpenDialog(win, { title:"Ajouter un dossier de jeux", properties:["openDirectory"] });
    if (picked.canceled || !picked.filePaths[0]) return false;
    const directory = fs.realpathSync(picked.filePaths[0]);
    const within = (base, child) => {
      const rel = path.relative(base, child);
      return !rel || (!rel.startsWith(".."+path.sep) && rel !== ".." && !path.isAbsolute(rel));
    };
    if ([config.gamesDir, ...config.additionalGamesDirs, path.join(root,"public"), path.join(root,"data")].some(other => within(other,directory) || within(directory,other)))
      throw Error("Choisis un dossier distinct, sans chevauchement avec les autres dossiers ou les données du serveur.");
    if (config.additionalGamesDirs.length >= 30) throw Error("Limite de 30 dossiers supplémentaires.");
    const answer = await dialog.showMessageBox(win,{type:"warning",buttons:["Annuler","Ajouter"],defaultId:0,cancelId:0,title:"Ajouter un dossier",message:"Partager les jeux détectés dans ce dossier ?",detail:directory+" — Les clients du réseau autorisé pourront télécharger les jeux sans compte."});
    if (answer.response !== 1) return false;
    const next = {...config, additionalGamesDirs:[...config.additionalGamesDirs,directory]};
    saveConfig(root,next); config=next;
    const count = await server.addGamesRoot(directory);
    return {directory,count};
  });
  guard("ark-server-desktop-remove-storage", async directory => {
    if (!config.additionalGamesDirs.includes(directory)) return false;
    const answer = await dialog.showMessageBox(win,{type:"warning",buttons:["Annuler","Retirer et redémarrer"],defaultId:0,cancelId:0,title:"Retirer un dossier",message:"Retirer ce dossier du catalogue ?",detail:"Aucun fichier ne sera supprimé. Les transferts actifs seront interrompus."});
    if (answer.response !== 1) return false;
    const next = {...config,additionalGamesDirs:config.additionalGamesDirs.filter(dir=>dir!==directory)};
    saveConfig(root,next); config=next; restart(); return true;
  });
  guard("ark-server-desktop-origins", async values => {
    const origins = normalizeOrigins(values);
    if (JSON.stringify(origins) === JSON.stringify(config.importOrigins)) return false;
    const answer = await dialog.showMessageBox(win, { type:"warning", buttons:["Annuler","Enregistrer et redémarrer"], cancelId:0, defaultId:0,
      title:"Origines de téléchargement", message:"Redémarrer le serveur ?", detail:"Les demandes en attente sont conservées ; les transferts actifs seront interrompus." });
    if (answer.response !== 1) return false;
    const next = { ...config, importOrigins: origins }; saveConfig(root, next); config = next; restart(); return true;
  });
}
function restart() {
  // A portable installer may extract Electron into a temporary directory.
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  app.relaunch(portable && fs.existsSync(portable) ? { execPath: portable, args: [] } : { args: [] });
  app.quit();
}
async function start() {
  config = loadConfig(root);
  if (smoke) config = { ...config, lanEnabled: true, importOrigins:["https://ark-smoke.invalid"] };
  server = createServer({
    dataDir: path.join(root, "data"), publicDir: path.join(root, "public"), gamesDir: config.gamesDir, additionalGamesDirs: config.additionalGamesDirs,
    adminToken: config.adminToken, allowRegistration: config.registrationEnabled, importOrigins: config.importOrigins,
    releaseTag: version.tag || "v" + version.version, lanMode: config.lanEnabled,
    ...(smoke?{fetchImpl:async(url)=>{
      if(url==="https://ark-smoke.invalid/fixture.zip"){const bytes=Buffer.concat([Buffer.from("504b0506","hex"),Buffer.alloc(18)]);return new Response(bytes,{headers:{"Content-Length":String(bytes.length),"Content-Type":"application/octet-stream"}});}
      if(url!=="https://ark-smoke.invalid/index")throw Error("Unexpected smoke network request");
      return Response.json({name:"Synthetic source",downloads:[{title:"Synthetic packaging test v1.2",uris:["https://ark-smoke.invalid/fixture.zip"]},{title:"Alternate fixture",uris:["magnet:?xt=fixture2"]}]});
    }}:{}),
    updateRegistration: enabled => {
      const next = { ...config, registrationEnabled: enabled };
      saveConfig(root, next); config = next;
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(smoke ? 0 : 8787, config.lanEnabled ? "0.0.0.0" : "127.0.0.1", resolve);
  });
  origin = "http://127.0.0.1:" + server.address().port;
  const icon = path.join(__dirname, "icon.ico");
  win = new BrowserWindow({
    title: "ArkV2 Server", width: 1240, height: 850, minWidth: 700, minHeight: 550,
    backgroundColor: "#0b141b", show: !smoke, autoHideMenuBar: true,
    icon: fs.existsSync(icon) ? icon : path.join(__dirname, "../dashboard/admin-icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => { if (url !== origin + "/admin") event.preventDefault(); });
  win.webContents.on("will-redirect", event => event.preventDefault());
  win.webContents.on("will-attach-webview", event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  registerIpc();
  if (!smoke) {
    try {
      tray = new Tray(nativeImage.createFromPath(fs.existsSync(icon) ? icon : path.join(__dirname, "../dashboard/admin-icon.png")));
      tray.setToolTip("ArkV2 Server — en cours");
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: "Ouvrir ArkV2 Server", click: () => { win.show(); win.focus(); } },
        { label: "Arrêter le serveur", click: () => app.quit() }
      ]));
      tray.on("double-click", () => { win.show(); win.focus(); });
      win.on("close", event => { if (!quitting && tray) { event.preventDefault(); win.hide(); } });
    } catch { tray = null; }
  }
  await win.loadURL(origin + "/admin");
  if (smoke) await smokeTest();
}
async function smokeTest() {
  const ok = await win.webContents.executeJavaScript(`(async () => {
    const wait = async predicate => { for(let i=0;i<200;i++){if(predicate()) return true; await new Promise(r=>setTimeout(r,100))} return false; };
    if (!(await wait(() => !document.getElementById('dashboard').hidden))) return false;
    if (!(await wait(() => !document.getElementById('client-connection').hidden && document.getElementById('lan-state').textContent.includes('Activé')))) return false;
    document.querySelector('[data-view=catalogue]').click();
    if(document.querySelector('[data-page=catalogue]').hidden)return false;
    document.getElementById('add-game').click();
    const file = new File(['ArkV2 synthetic smoke test data'], 'Smoke Test.zip', {type:'application/zip'});
    const dt = new DataTransfer(); dt.items.add(file);
    const input = document.getElementById('game-upload'); input.files = dt.files; input.dispatchEvent(new Event('change'));
    document.getElementById('game-title').value = 'Native smoke fixture';
    document.getElementById('game-form').requestSubmit();
    if (!(await wait(() => !document.getElementById('game-editor').open && document.getElementById('games').textContent.includes('Native smoke fixture')))) return false;
    document.querySelector('#games button').click();
    if (!(await wait(() => document.getElementById('game-editor').open && document.getElementById('game-title').value === 'Native smoke fixture'))) return false;
    document.getElementById('game-title').value = 'Edited smoke fixture';
    document.getElementById('game-form').requestSubmit();
    return wait(() => !document.getElementById('game-editor').open && document.getElementById('games').textContent.includes('Edited smoke fixture'));
  })()`);
  if (!ok) throw Error("Admin window, upload or edit failed.");
  const manifest = JSON.parse(fs.readFileSync(path.join(config.gamesDir, "catalog.json"), "utf8"));
  if (manifest.games[0]?.title !== "Edited smoke fixture") throw Error("Catalog changes were not persisted.");
  const info = await fetch(origin + "/health").then(res => res.json());
  if (!info.localAdminOnly || server.address().address !== "0.0.0.0") throw Error("LAN mode was not enabled.");
  if(info.appVer!==version.version || info.releaseTag!==version.tag)throw Error("Unexpected packaged release version.");
  const sourceAction=async data=>{
    const response=await fetch(origin+"/ark/v1/admin/sources",{method:"POST",headers:{Authorization:"Bearer "+config.adminToken,"Content-Type":"application/json"},body:JSON.stringify(data)});
    if(!response.ok)throw Error("Packaged source API HTTP "+response.status);
    return response.json();
  };
  if((await sourceAction({op:"igdbStatus"})).configured!==false)throw Error("Unexpected IGDB configuration in test profile.");
  if((await sourceAction({op:"linkerImport",games:[{id:987654,name:"Synthetic packaging test"}]})).imported!==1)
    throw Error("Packaged linker import failed.");
  await sourceAction({op:"sync",url:"https://ark-smoke.invalid/index"});
  const diagnostic=await win.webContents.executeJavaScript(`(async()=>{
    const wait=async predicate=>{for(let i=0;i<200;i++){if(predicate())return true;await new Promise(r=>setTimeout(r,100));}return false;};
    document.querySelector('[data-view=linker]').click();
    document.getElementById('igdb-search-mode').value='local';
    document.getElementById('igdb-query').value='Synthetic packaging';
    document.getElementById('igdb-search-form').requestSubmit();
    if(!await wait(()=>document.querySelector('#igdb-results button.game-result')))return false;
    document.querySelector('#igdb-results button.game-result').click();
    if(!await wait(()=>document.querySelector('.reference-row')&&document.getElementById('debug-message').textContent.includes('actualisé')))return false;
    const approval=[...document.querySelectorAll('.reference-actions button')].find(b=>b.textContent==='Autoriser cette archive');
    if(!approval)return false;approval.click();approval.click();
    if(!await wait(()=>[...document.querySelectorAll('.reference-actions button')].some(b=>b.textContent==='Retirer l’autorisation')))return false;
    document.getElementById('debug-source-query').value='Alternate fixture';
    document.getElementById('debug-source-form').requestSubmit();
    if(!await wait(()=>document.querySelector('.reference-row strong')?.textContent==='Alternate fixture'))return false;
    const assign=[...document.querySelectorAll('.reference-actions button')].find(b=>b.textContent==='Associer');
    if(!assign)return false;assign.click();assign.click();
    if(!await wait(()=>document.querySelector('.reference-row .status')?.textContent==='Liée'))return false;
    const unlink=[...document.querySelectorAll('.reference-actions button')].find(b=>b.textContent==='Délier');
    if(!unlink)return false;unlink.click();unlink.click();
    return wait(()=>document.querySelector('.reference-row .status')?.textContent==='Exclue');
  })()`);
  if(!diagnostic)throw Error("Packaged linker diagnostic/approval UI failed.");
  const guest="guest-"+"a".repeat(64);
  const api=async(route,data)=>{const response=await fetch(origin+route,{method:data?"POST":"GET",headers:{Authorization:"Bearer "+guest,...(data?{"Content-Type":"application/json"}:{})},body:data?JSON.stringify(data):undefined});if(!response.ok)throw Error("Packaged download HTTP "+response.status);return response;};
  const resolved=await (await api("/ark/v1/games/resolve",{title:"Synthetic packaging test"})).json();
  if(resolved.game?.state!=="onDemand")throw Error("Approved archive not resolvable.");
  let {job}=await (await api("/ark/v1/jobs",{gameId:resolved.game.id})).json();
  for(let i=0;i<200&&["queued","preparing"].includes(job.state);i++){await new Promise(r=>setTimeout(r,50));({job}=await (await api("/ark/v1/jobs/"+job.id)).json());}
  if(job.state!=="ready")throw Error("Archive preparation failed: "+job.error);
  const download=await api("/ark/v1/jobs/"+job.id+"/file"),bytes=Buffer.from(await download.arrayBuffer());
  if(bytes.length!==22||download.headers.get("X-ArkV2-SHA256")!==require("node:crypto").createHash("sha256").update(bytes).digest("hex"))throw Error("Packaged download integrity failed.");
  const stats=await fetch(origin+"/ark/v1/sources/stats").then(res=>res.json());
  if(stats.linker?.games!==1)throw Error("Packaged linker database failed.");
  if((await sourceAction({op:"igdbIndexStart"})).phase!=="disconnected")throw Error("Packaged indexer did not start.");
  if((await sourceAction({op:"igdbIndexPause"})).enabled!==false)throw Error("Packaged indexer did not pause.");
  const backup=await sourceAction({op:"linkerExport"});
  if(backup.format!=="arkv2-igdb-mappings"||backup.games[0]?.id!==987654||Object.keys(backup).length!==5)throw Error("Packaged export failed.");
  const resetUi=await win.webContents.executeJavaScript(`(async()=>{
    document.getElementById('linker-reset-open').click();
    if(document.getElementById('linker-reset-confirm').hidden)return false;
    document.getElementById('linker-reset-confirm-button').click();
    for(let i=0;i<200;i++){if(document.getElementById('linker-reset-status').textContent.includes('réinitialisée'))return true;await new Promise(r=>setTimeout(r,100));}
    return false;
  })()`);
  if(!resetUi)throw Error("Packaged linker reset UI failed.");
  const cleared=await sourceAction({op:"linkerExport"});
  if(cleared.games.length||cleared.links.length||cleared.results.length)throw Error("Packaged linker reset did not clear the database.");
  const resetStatus=await sourceAction({op:"igdbIndexStatus"});
  if(resetStatus.enabled||resetStatus.total!==2||resetStatus.pending!==2)throw Error("Packaged linker reset did not preserve the sources.");
  finishSmoke(true, "native Windows server, LAN, admin, upload, edit, diagnostic UI, archive approval, download integrity, manual link, unlink, indexer, backup and reset");
}
function finishSmoke(ok, message) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "smoke-result.txt"), (ok ? "PASS: " : "FAIL: ") + message + "\n");
  console.log(message);
  quitting = true; server?.closeAllConnections(); server?.close(); app.exit(ok ? 0 : 1);
}
app.on("before-quit", () => { quitting = true; server?.closeAllConnections(); server?.close(); });
app.on("window-all-closed", () => { if (!tray) app.quit(); });

