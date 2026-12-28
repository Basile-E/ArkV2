"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { isPrivateIPv4, lanAddresses, lanRequestAllowed } = require("../server/network.cjs");
const { normalizeServer, normalizeServerInput, probeServer, requestArkJson } = require("../electron/modules/core/ark-server");
const { createServer } = require("../server/server.cjs");
const { downloadPackage } = require("../electron/modules/downloads/ark-catalog.cjs");
const { loadConfig, saveConfig } = require("../server/desktop/config.cjs");

test("private LAN address input is convenient but public HTTP and non-origins are refused", () => {
  for (const ip of ["10.0.0.2","172.16.0.2","172.31.255.254","192.168.1.50"]) {
    assert.equal(isPrivateIPv4(ip), true);
    assert.equal(normalizeServerInput(ip), "http://" + ip + ":8787");
    assert.equal(normalizeServer("http://" + ip + ":8787/"), "http://" + ip + ":8787");
  }
  assert.equal(normalizeServerInput(" 192.168.1.50:9000 "), "http://192.168.1.50:9000");
  assert.equal(normalizeServerInput("localhost"), "http://localhost:8787");
  assert.equal(normalizeServerInput("[::1]"), "http://[::1]:8787");
  for (const value of ["","http://example.org","http://8.8.8.8:8787","172.32.0.1","172.15.0.1","192.169.1.1","169.254.1.1","100.64.1.1","http://192.168.1.1/other","http://x@y@192.168.1.1","http://192.168.1.1?x=1","https://api.ascendara.app","ftp://192.168.1.1"])
    assert.throws(() => normalizeServerInput(value), undefined, value);
  assert.equal(normalizeServerInput("https://server.example.test"), "https://server.example.test");
});
test("advertised IPs are private, deduplicated and omit loopback and public interfaces", () => {
  const result = lanAddresses(8787, {
    Loopback:[{internal:true,family:"IPv4",address:"127.0.0.1"}],
    Ethernet:[{internal:false,family:"IPv4",address:"192.168.1.50"},{internal:false,family:"IPv6",address:"fe80::1"}],
    Other:[{internal:false,family:4,address:"192.168.1.50"},{internal:false,family:4,address:"10.10.1.2"},{internal:false,family:4,address:"8.8.8.8"}],
  });
  assert.deepEqual(result, [{name:"Ethernet",address:"192.168.1.50",url:"http://192.168.1.50:8787"},{name:"Other",address:"10.10.1.2",url:"http://10.10.1.2:8787"}]);
});
test("LAN peers may use client routes but cannot reach admin, even with spoofed proxy headers", () => {
  const req = (remote,local,host) => ({ socket:{remoteAddress:remote,localAddress:local}, headers:{host,"x-forwarded-for":"127.0.0.1"} });
  const peer = req("192.168.1.20","192.168.1.50","192.168.1.50:8787");
  assert.equal(lanRequestAllowed(peer,"/ark/v1/catalog"),true);
  assert.equal(lanRequestAllowed(peer,"/ark/v1/login"),true);
  for (const route of ["/admin","/admin.js","/admin.css","/admin-icon.png","/ark/v1/admin/settings","/ark/v1/admin/games"])
    assert.equal(lanRequestAllowed(peer,route),false);
  assert.equal(lanRequestAllowed(req("8.8.8.8","192.168.1.50","192.168.1.50:8787"),"/health"),false);
  assert.equal(lanRequestAllowed(req("192.168.1.20","192.168.1.50","evil.example:8787"),"/health"),false);
  assert.equal(lanRequestAllowed(req("::ffff:192.168.1.20","::ffff:192.168.1.50","192.168.1.50:8787"),"/health"),true);
  assert.equal(lanRequestAllowed(req("127.0.0.1","127.0.0.1","localhost:8787"),"/admin"),true);
  assert.equal(lanRequestAllowed(req("127.0.0.1","127.0.0.1","evil.example:8787"),"/admin"),false);
});
test("probe sends no credentials, rejects non-Ark servers and refuses redirects; native API is route-bound", async () => {
  const calls = [];
  const fake = async (url, options) => { calls.push({url,options}); return Response.json({service:"ArkV2",catalog:true}); };
  const result = await probeServer("192.168.1.50", fake);
  assert.equal(result.url,"http://192.168.1.50:8787");
  assert.equal(calls[0].url,result.url+"/health");
  assert.equal(calls[0].options.redirect,"error");
  assert.equal(calls[0].options.headers.Authorization,undefined);
  await assert.rejects(() => probeServer("192.168.1.50",async () => Response.json({service:"Other"})), /not an ArkV2 Server/);
  await assert.rejects(() => probeServer("192.168.1.50",async () => { throw Error("offline"); }), /Cannot reach/);
  await assert.rejects(() => requestArkJson(result.url,"/ark/v1/admin/catalog",{},fake), /Invalid ArkV2 API request/);
  await assert.rejects(() => requestArkJson(result.url,"https://other.invalid",{},fake), /Invalid ArkV2 API request/);
  await assert.rejects(() => requestArkJson(result.url,"/ark/v1/catalog",{token:"bad"},fake), /Invalid ArkV2 session/);
  assert.equal(calls.length,1);
});
test("LAN preference is opt-in and persists for existing desktop profiles", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"ark-lan-profile-"));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const config = loadConfig(root);
  assert.equal(config.lanEnabled,false);
  const {lanEnabled, ...old} = config;
  saveConfig(root,old);
  assert.equal(loadConfig(root).lanEnabled,false);
  saveConfig(root,{...loadConfig(root),lanEnabled:true});
  assert.equal(loadConfig(root).lanEnabled,true);
  assert.equal(loadConfig(root).adminToken,config.adminToken);
});
test("real HTTP LAN mode supports registration, authenticated catalog and download, while administration stays local", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"ark-lan-real-"));
  const gamesDir = path.join(root,"games"), downloadDir = path.join(root,"downloads");
  fs.mkdirSync(gamesDir); fs.mkdirSync(downloadDir);
  const content = Buffer.from("ArkV2 LAN synthetic archive");
  fs.writeFileSync(path.join(gamesDir,"LAN Fixture.zip"),content);
  const adminToken = "synthetic-admin-token-0123456789abcdef";
  const server = createServer({dataDir:path.join(root,"data"),publicDir:path.join(root,"public"),gamesDir,allowRegistration:true,lanMode:true,adminToken});
  t.after(async () => { if (server.listening) await new Promise(resolve=>server.close(resolve)); fs.rmSync(root,{recursive:true,force:true}); });
  await new Promise((resolve,reject) => { server.once("error",reject); server.listen(0,"0.0.0.0",resolve); });
  const port = server.address().port, local = "http://127.0.0.1:"+port;
  const localAdmin = await fetch(local+"/ark/v1/admin/catalog",{headers:{Authorization:"Bearer "+adminToken}});
  assert.equal(localAdmin.status,200); await localAdmin.json();
  const address = lanAddresses(port)[0];
  const origin = address?.url || local;
  assert.equal((await probeServer(origin)).info.localAdminOnly,true);
  if (address) {
    for (const route of ["/admin","/ark/v1/admin/catalog"]) {
      const denied = await fetch(origin+route,{headers:{Authorization:"Bearer "+adminToken}});
      assert.equal(denied.status,403); await denied.json();
    }
  } else t.diagnostic("No private IPv4 interface; exercised actual HTTP on loopback and deterministic remote-address tests above.");
  const {token} = await requestArkJson(origin,"/ark/v1/register",{method:"POST",data:{username:"lancustomer",password:"synthetic-password-for-test"}});
  const catalog=await requestArkJson(origin,"/ark/v1/catalog",{token});
  assert.equal(catalog.games.length,1);
  const result = await fetch(origin+"/ark/v1/jobs",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({gameId:catalog.games[0].id})});
  assert.equal(result.status,201);
  const {job} = await result.json();
  const file=await downloadPackage({origin,job,token,directory:downloadDir});
  assert.deepEqual(fs.readFileSync(file),content);
});
