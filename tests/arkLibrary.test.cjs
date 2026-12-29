"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { createCatalog } = require("../server/catalog.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");

test("Hydra directory is read-only on the LAN, cached and browsable beyond the initial catalogue", async (t) => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY)");
  const gamesDir = fs.mkdtempSync(path.join(os.tmpdir(), "ark-directory-"));
  const adminToken = "a".repeat(32),
    url = "https://games.example/list.json";
  let calls = 0;
  const fetchImpl = async (target, options) => {
    assert.equal(options.redirect, "error");
    if (target === url)
      return Response.json({
        name: "Sample",
        downloads: Array.from({ length: 5012 }, (_, i) => ({
          title: "Game " + i,
          uris: ["magnet:?xt=test"],
        })),
      });
    assert.equal(
      target,
      "https://api.hydralibrary.com/sources?page=1&limit=100",
    );
    calls++;
    return Response.json({
      sources: [
        {
          url,
          title: "Sample",
          status: ["Trusted"],
          gamesCount: 5012,
          stats: { installs: 42, copies: 12, recentActivity: 6 },
          addedDate: "2026-01-03",
          rating: { avg: 3.8, total: 8 },
          topDownloadOption: [{ name: "torrent", count: 5012 }],
        },
      ],
      totalPages: 1,
    });
  };
  const catalog = createCatalog({
    db,
    gamesDir,
    adminToken,
    importOrigins: ["https://games.example"],
    fetchImpl,
  });
  t.after(() => {
    catalog.stop();
    db.close();
    fs.rmSync(gamesDir, { recursive: true, force: true });
  });
  async function call(route, data, admin = false) {
    let result;
    assert(
      await catalog.handle({
        req: {
          method: data ? "POST" : "GET",
          headers: { authorization: admin ? "Bearer " + adminToken : "" },
        },
        route: "/ark/v1/" + route,
        body: async () => data,
        json: (_, __, obj) => (result = obj),
      }),
    );
    return result;
  }
  const [a, b] = await Promise.all([call("directory"), call("directory")]);
  assert.equal(calls, 1);
  assert.deepEqual(a, b);
  const card = a.directory[0];
  assert.equal(card.installs, 42);
  assert.equal(card.rating, 3.8);
  assert.equal(card.count, 5012);
  assert.equal(card.url, undefined);
  await assert.rejects(call("admin/sources", { op: "subscribe", url }), {
    status: 401,
  });
  await assert.rejects(
    call(
      "admin/sources",
      { op: "subscribe", url: "https://other.example/x" },
      true,
    ),
    { status: 400 },
  );
  await call("admin/sources", { op: "subscribe", url }, true);
  assert.equal((await call("directory")).directory[0].added, true);
  const page = await call("catalog/search", { query: "Game 5011" });
  assert.equal(page.total, 1);
  assert.equal(page.games[0].title, "Game 5011");
  assert.equal(page.games[0].state, "missing");
  assert.equal((await call("catalog/search", {})).games.length, 200);
  assert.equal((await call("catalog")).total, 5012);
});
