"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

test("ProtonDB resolves exact Steam titles and combines Proton, Deck and controller data directly", async () => {
  const handlers = new Map(), requests = [];
  const original = Module._load;
  const file = require.resolve("../electron/modules/compat/protondb.js");
  delete require.cache[file];
  Module._load = function (name, ...args) {
    if (name === "electron") return { ipcMain: { handle: (name, fn) => handlers.set(name, fn) } };
    if (name === "axios") return { create: () => ({ get: async (url, opts) => {
      requests.push(url);
      if (url.includes("storesearch")) {
        const name = opts.params.term;
        if (name === "Ambiguous") return { data: { items: [{ id: 8, name }, { id: 9, name }] } };
        if (name === "Unknown") return { data: { items: [{ id: 8, name: "Wrong Title" }] } };
        return { data: { items: [{ id: 42, name: "Original: Fixture™", type: "app" }] } };
      }
      if (url.includes("protondb.com")) return { data: { tier: "gold", trendingTier: "platinum", total: 72 } };
      if (url.includes("compatibilityreport")) return { data: { results: { resolved_category: 3 } } };
      if (url.includes("appdetails")) return { data: { 42: { data: { categories: [{ id: 28 }] } } } };
      throw Error("Unexpected request");
    } }) };
    return original.call(this, name, ...args);
  };
  let module;
  try { module = require(file); } finally { Module._load = original; }
  module.registerProtonDbHandlers();
  assert.equal(await handlers.get("protondb-find-steam-app")(null, "Original Fixture"), 42);
  assert.equal(await handlers.get("protondb-find-steam-app")(null, "Ambiguous"), null);
  assert.equal(await handlers.get("protondb-find-steam-app")(null, "Unknown"), null);
  const result = await handlers.get("protondb-get-rating")(null, 42);
  assert.deepEqual(result, { appId: 42, protondb: { tier: "gold", trendingTier: "platinum", confidence: null, total: 72 }, deck: "verified", controllerSupport: "full" });
  assert.equal(await handlers.get("protondb-get-rating")(null, -1), null);
  assert.ok(requests.every(url => !url.includes("ascendara")));
  delete require.cache[file];
});
