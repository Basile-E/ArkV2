const { test } = require("node:test");
const assert = require("node:assert/strict");
const ping = require("../electron/modules/app/livePing");

test("ArkV2 never sends installation presence", async () => {
  const previous = global.fetch;
  let requests = 0;
  global.fetch = async () => { requests++; throw new Error("unexpected request"); };
  try {
    ping.startLivePing();
    await ping.refreshLivePing();
    ping.stopLivePing();
    assert.equal(requests, 0);
  } finally { global.fetch = previous; }
});
