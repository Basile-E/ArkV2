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
