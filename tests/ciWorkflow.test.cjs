const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("release workflow builds only the Windows server", () => {
  const dir = path.join(__dirname, "../.github/workflows");
  const workflows = fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => /\.ya?ml$/.test(name)) : [];
  assert.deepEqual(workflows, ["server-release.yml"]);
  const workflow = fs.readFileSync(path.join(dir, workflows[0]), "utf8");
  assert.match(workflow, /pack-portable\.py --target win32-x64/);
  assert.doesNotMatch(workflow, /darwin|macos|yarn test|node --test/i);
  const pkg = require("../package.json");
  assert.equal(pkg.scripts["release:local"], "node scripts/release-local.cjs");
});
