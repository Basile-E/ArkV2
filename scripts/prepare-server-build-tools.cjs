"use strict";
// The Windows portable server is self-contained and does not use React, Vite,
// or the client dependencies. Reuse the root lock and only install the tools.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const dir = path.join(root, ".cache", "arkv2-server-tools");
const pkg = require("../package.json");
fs.mkdirSync(dir, {recursive:true});
const dependencies = Object.fromEntries(["electron","electron-builder"].map(name => {
  const version = pkg.devDependencies?.[name] || pkg.dependencies?.[name];
  if (!version) throw Error("Missing locked packaging dependency: " + name);
  return [name,version];
}));
fs.writeFileSync(path.join(dir,"package.json"), JSON.stringify({name:"arkv2-server-build-tools",version:"0.0.0",private:true,dependencies},null,2)+"\n");
fs.copyFileSync(path.join(root,"yarn.lock"),path.join(dir,"yarn.lock"));
