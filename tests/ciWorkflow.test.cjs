const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("release builds are local only; no GitHub Actions workflow is active", () => {
  const dir = path.join(__dirname, "../.github/workflows");
  const workflows = fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => /\.ya?ml$/.test(name)) : [];
  assert.deepEqual(workflows, []);
  const pkg = require("../package.json");
  assert.equal(pkg.scripts["release:local"], "node scripts/release-local.cjs");
});
