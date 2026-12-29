"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { createCatalog } = require("../server/catalog.cjs");
const { setTimeout: wait } = require("node:timers/promises");
test("Directory, Hydra and Ascendara snapshots, verified server download and offline cache", async (t) => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('device')",
  );
  const gamesDir = fs.mkdtempSync(path.join(os.tmpdir(), "ark-index-"));
  const origin = "https://games.example",
    url = origin + "/hydra",
    adminToken = "a".repeat(32);
  const bytes = Buffer.from("test game"),
    sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  const docs = {
    "/list": {
      sources: [
        { url, name: "Games", status: ["Trusted"], categories: ["Puzzle"] },
        { url: "https://other.example/index" },
      ],
    },
    "/hydra": {
      name: "Games",
      downloads: [
        {
          title: "Alpha",
          uris: [origin + "/a.zip"],
          bytes: bytes.length,
          sha256,
        },
        { title: "Beta", uris: ["magnet:?xt=test"] },
      ],
    },
    "/asc": {
      games: [
        {
          game: "Alpha",
          category: ["Action"],
          description: "Adventure",
          download_links: { mirror: origin + "/a.zip" },
        },
      ],
    },
  };
  const fetchImpl = async (link, opts) => {
    assert.equal(opts.redirect, "error");
    assert.equal(new URL(link).origin, origin);
    return link.endsWith(".zip")
      ? new Response(bytes)
      : Response.json(docs[new URL(link).pathname]);
  };
  const start = () =>
    createCatalog({
      db,
      gamesDir,
      adminToken,
      fetchImpl,
      importOrigins: [origin],
    });
  let catalog = start();
  t.after(() => {
    catalog.stop();
    db.close();
    fs.rmSync(gamesDir, { recursive: true, force: true });
  });
  async function call(
    data,
    route = "/ark/v1/admin/sources",
    token = adminToken,
  ) {
    let result;
    await catalog.handle({
      req: {
        method: data ? "POST" : "GET",
        headers: { authorization: "Bearer " + token },
      },
      route,
      requireCatalogUser: () => ({ id: "device" }),
      body: async () => data,
      json: (_, __, obj) => (result = obj),
    });
    return result;
  }
  await assert.rejects(call({ op: "list" }, undefined, "bad"), { status: 401 });
  const dir = (await call({ op: "browse", url: origin + "/list" })).directory;
  assert.equal(dir[0].trusted, true);
  assert.equal(dir[1].enabled, false);
  await assert.rejects(call({ op: "sync", url: dir[1].url }), { status: 400 });
  await call({ op: "sync", url });
  await call({ op: "sync", url: origin + "/asc" });
  const lookup = (title, steamAppId) =>
    call({title, steamAppId}, "/ark/v1/games/resolve");
  const original = docs["/hydra"];
  docs["/hydra"] = {
    name: "Games",
    downloads: [
      {...original.downloads[0], title:"Schedule 1 v0.4.8f10 [Portable]"},
      {title:"Schedule II",uris:["magnet:?xt=test"]},
      {...original.downloads[0], title:"L’Étoile™ II - Deluxe Edition (v1.2.3 + 3 DLCs) [MULTi12] [FitGirl Repack]"},
      {title:"Orbit.Build.12973-TENOKE",uris:["magnet:?xt=test"]},
      {title:"Another title", steam_appid: 456, uris:["magnet:?xt=test"]},
      {title:"Orbit 2", steamAppId: 789, uris:["magnet:?xt=test"]},
    ],
  };
  await call({op:"sync", url});
  const schedule = await lookup("Schedule I",3164500);
  assert.equal(schedule.game?.title,"Schedule 1 v0.4.8f10 [Portable]");
  assert.equal((await lookup("Schedule I")).game.id,schedule.game.id);
  assert.equal((await lookup("Schedule 1")).game.id,schedule.game.id);
  assert.equal((await lookup("Schedule I (0.4.8f10)")).game.id,schedule.game.id);
  assert.equal((await lookup("Schedule I v0.4.8f10 + Online")).game.id,schedule.game.id);
  assert.equal((await lookup("Schedule I (Early Access)")).game.id,schedule.game.id);
  assert.equal((await lookup("Schedule 2")).reason,"unsupported");
  assert.equal((await lookup("Schedule")).reason,"not_found");
  const search = {op:"search",title:"Schedule I",steamAppId:3164500};
  await assert.rejects(call(search,undefined,"bad"),{status:401});
  const result = await call(search);
  assert.equal(result.results[0].status,"ready");
  assert.equal(result.results[1].status,"related");
  assert(!JSON.stringify(result).includes(origin));
  assert.equal((await call({op:"search",title:"Schedule 2"})).results[0].status,"unsupported");
  const found = await lookup("L'Etoile 2");
  assert.equal(found.game?.state, "onDemand");
  assert.equal(found.game.indexName, "Games");
  assert.equal((await lookup("L'Etoile 3")).reason, "not_found");
  assert.equal((await lookup("Orbit")).reason, "unsupported");
  assert.equal((await lookup("Orbit 2", 999)).reason, "not_found");
  assert.equal((await lookup("Orbit 2 DLC")).reason, "not_found");
  assert.equal((await lookup("Localized name",456)).reason, "unsupported");
  assert.equal((await lookup("Orbit 2",789)).reason, "unsupported");
  await call({op:"linkerImport",games:[{id:321,name:"Schedule I",steamAppId:3164500,aliases:["Schedule 1"]}]});
  const linked=await lookup("Schedule I",3164500);
  assert.equal(linked.game.igdbId,321);
  assert.equal((await call({op:"search",title:"Schedule I"})).results[0].link.id,321);
  docs["/hydra"] = original;
  await call({op:"sync",url});
  docs["/hydra"] = { games: [] };
  await assert.rejects(call({ op: "sync", url }), { status: 400 });
  const list = async () => (await call(null, "/ark/v1/catalog")).games;
  assert.deepEqual(await list(), []);
  const stats = await call(null, "/ark/v1/sources/stats");
  assert.equal(stats.total, 2);
  assert.deepEqual(
    stats.sources.map((s) => s.count),
    [2, 1],
  );
  const resolve = (title) => call({ title }, "/ark/v1/games/resolve");
  const games = [(await resolve("alpha")).game];
  assert.equal((await resolve("Gamma")).reason, "not_found");
  assert.equal((await resolve("Beta")).reason, "unsupported");
  assert.equal(games[0].state, "onDemand");
  assert.deepEqual(games[0].categories, ["Action"]);

  assert(!JSON.stringify(games).includes(origin));
  const {
    requestArkJson,
    DEFAULT_SERVER,
  } = require("../electron/modules/core/ark-server.js");
  const { job } = await requestArkJson(
    DEFAULT_SERVER,
    "/ark/v1/jobs",
    {
      method: "POST",
      token: "guest-" + "b".repeat(64),
      data: { gameId: games[0].id },
    },
    async (address, options) => {
      assert.equal(options.method, "POST");
      return Response.json(
        await call(JSON.parse(options.body), new URL(address).pathname),
      );
    },
  );
  for (
    let i = 0;
    i < 100 &&
    db.prepare("SELECT state FROM catalog_jobs").get().state !== "ready";
    i++
  )
    await wait(20);
  assert.equal((await list())[0].state, "available");
  assert.deepEqual(
    fs.readFileSync(path.join(gamesDir, games[0].fileName)),
    bytes,
  );
  catalog.stop();
  catalog = start();
  assert.equal((await list()).length, 1);
  assert.equal((await resolve("Alpha")).game.state, "available");
  await call({ op: "remove", url });
  assert.equal((await call({ op: "list" })).sources.length, 1);
  assert.equal((await resolve("Alpha")).game.state, "available");
  const chunks = [];
  const res = new (require("node:stream").Writable)({
    write(chunk, encoding, next) {
      chunks.push(chunk);
      next();
    },
  });
  res.writeHead = (status, headers) => {
    assert.equal(status, 200);
    assert.equal(headers["X-ArkV2-SHA256"], sha256);
  };
  await catalog.handle({
    req: { method: "GET", headers: {} },
    res,
    route: "/ark/v1/jobs/" + job.id + "/file",
    requireCatalogUser: () => ({ id: "device" }),
  });
  assert.deepEqual(Buffer.concat(chunks), bytes);
  assert(fs.existsSync(path.join(gamesDir, games[0].fileName)));
});
