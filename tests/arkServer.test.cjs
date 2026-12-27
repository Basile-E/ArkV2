const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createServer } = require("../server/server.cjs");
const { normalizeServer, resolveServer } = require("../electron/modules/core/ark-server");

test("server configuration rejects upstream origins and insecure remote transport", () => {
  assert.equal(normalizeServer(), "http://127.0.0.1:8787");
  assert.equal(normalizeServer("https://ark.example.local/"), "https://ark.example.local");
  for (const bad of ["https://api.ascendara.app", "http://example.org", "https://user:pw@example.org", "https://example.org/api"])
    assert.throws(() => normalizeServer(bad));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ark-config-"));
  try {
    fs.writeFileSync(path.join(folder, "arkv2-server.json"), '{"serverUrl":"https://ark.example.local"}');
    assert.equal(resolveServer(folder, {}), "https://ark.example.local");
    assert.equal(resolveServer(folder, { ARKV2_SERVER_URL: "http://127.0.0.1:9000" }), "http://127.0.0.1:9000");
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test("selfhost account, private snapshot, CORS, logout and persistence", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ark-server-"));
  const dataDir = path.join(root, "data"), publicDir = path.join(root, "public");
  let server = createServer({ dataDir, publicDir, allowRegistration: true });
  const start = () => new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const close = () => new Promise(resolve => server.close(resolve));
  t.after(async () => { if (server.listening) await close(); fs.rmSync(root, { recursive: true, force: true }); });
  await start();
  const request = async (route, method = "GET", data, token, origin) => {
    const response = await fetch("http://127.0.0.1:" + server.address().port + route, {
      method, headers: { ...(data ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: "Bearer " + token } : {}), ...(origin ? { Origin: origin } : {}) },
      body: data ? JSON.stringify(data) : undefined
    });
    return { status: response.status, data: await response.json() };
  };
  assert.equal((await request("/health")).data.service, "ArkV2");
  assert.equal((await request("/health","GET",undefined,undefined,"https://other.invalid")).status,403);
  const credentials = { username: "alice", password: "A-long-test-password" };
  const alice = await request("/ark/v1/register","POST",credentials);
  assert.equal(alice.status,201);
  const bob = await request("/ark/v1/register","POST",{ username:"bob", password:"Another-long-password" });
  assert.equal(bob.status,201);
  assert.equal((await request("/ark/v1/snapshot")).status,401);
  assert.equal((await request("/ark/v1/snapshot","PUT",{ snapshot: { organization: { "game-favorites":"[]" } } },alice.data.token)).status,200);
  assert.equal((await request("/ark/v1/snapshot","GET",undefined,bob.data.token)).data.snapshot,null);
  assert.equal((await request("/ark/v1/logout","POST",undefined,alice.data.token)).status,200);
  assert.equal((await request("/ark/v1/me","GET",undefined,alice.data.token)).status,401);
  fs.mkdirSync(path.join(publicDir,"json/v2"),{recursive:true});
  fs.writeFileSync(path.join(publicDir,"json/v2/games.json"),'{"games":[{"game":"Example"}]}');
  assert.equal((await request("/json/v2/games")).data.games[0].game,"Example");
  assert.equal((await request("/unknown")).status,404);
  await close();
  server = createServer({ dataDir,publicDir,allowRegistration:false });
  await start();
  assert.equal((await request("/ark/v1/register","POST",{username:"eve",password:"Another-long-password"})).status,403);
  const signedIn = await request("/ark/v1/login","POST",credentials);
  assert.equal(signedIn.status,200);
  assert.deepEqual((await request("/ark/v1/snapshot","GET",undefined,signedIn.data.token)).data.snapshot,{organization:{"game-favorites":"[]"}});
});
