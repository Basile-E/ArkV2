"use strict";
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const ROOT = path.resolve(__dirname, "..");
const { version: projectVersion } = require("../server/version.json");
function resolveVersion({ env = process.env, root = ROOT, version = projectVersion } = {}) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Invalid ArkV2 release version.");
  let revision = typeof env.GITHUB_SHA === "string" && /^[a-f0-9]{7,40}$/i.test(env.GITHUB_SHA) ? env.GITHUB_SHA.toLowerCase() : "";
  let dirty = false;
  if (!revision) {
    try {
      revision = execFileSync("git", ["rev-parse","HEAD"], { cwd: root, encoding:"utf8", stdio:["ignore","pipe","ignore"] }).trim();
      dirty = !!execFileSync("git", ["status","--porcelain","--untracked-files=no"], { cwd:root, encoding:"utf8", stdio:["ignore","pipe","ignore"] }).trim();
    } catch { revision = ""; }
  }
  const short = /^[a-f0-9]{7,40}$/i.test(revision) ? revision.slice(0,8).toLowerCase() : "local";
  return { version, revision: short, tag: "v" + version + "-" + short + (dirty ? "-dirty" : "") };
}
if (require.main === module) console.log(process.argv.includes("--json") ? JSON.stringify(resolveVersion()) : resolveVersion().tag);
module.exports = { resolveVersion };
