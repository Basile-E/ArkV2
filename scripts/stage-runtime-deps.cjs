"use strict";
// Copy the exact installed production dependency graph, preserving nested resolution.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const dest = path.resolve(process.argv[2]);
const seen = new Set();
function resolvePackage(name, parent) {
  for (let dir = parent; dir.startsWith(root); dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", name);
    if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
    if (dir === root) break;
  }
}
function copy(name, parent, optional) {
  const source = resolvePackage(name, parent);
  if (!source) {
    if (optional) return;
    throw Error("Missing runtime dependency: " + name);
  }
  if (seen.has(source)) return;
  seen.add(source);
  const target = path.join(dest, path.relative(root, source));
  fs.cpSync(source, target, {recursive:true, filter: p => p === source || path.basename(p) !== "node_modules"});
  const pkg = JSON.parse(fs.readFileSync(path.join(source,"package.json"),"utf8"));
  for (const dep of Object.keys(pkg.dependencies || {})) copy(dep, source, false);
  for (const dep of Object.keys(pkg.optionalDependencies || {})) copy(dep, source, true);
}
for (const name of Object.keys(require("../package.json").dependencies)) copy(name, root, false);
