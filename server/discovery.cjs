"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createGzip } = require("node:zlib");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const ignored = /^(?:\.|_?commonredist$|_?redists?$|directx$|prerequisites?$|vcredist$|dotnet$|support$|redistributables?$)/i;
const helper = /^(?:setup|install|unins|uninstall|dxsetup|vc_?redist|crash|unitycrashhandler|easyanticheat|beservice|updater|launcher)(?:[._ -]|\d|$)/i;
const comparable = value => value.toLowerCase().replace(/[^a-z0-9]/g, "");
function within(root, file) {
  const relative = path.relative(root, file);
  return relative !== "" && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}
function safeFile(root, relative) {
  if (!relative || path.isAbsolute(relative) || relative.split(/[\\/]/).some(p => !p || p === "." || p === "..")) return null;
  try {
    let current = root;
    for (const part of relative.split(path.sep)) {
      current = path.join(current, part);
      if (fs.lstatSync(current).isSymbolicLink()) return null;
    }
    const file = fs.realpathSync(current), stat = fs.lstatSync(file);
    return within(root, file) && stat.isFile() && stat.size > 0 ? { file, stat } : null;
  } catch { return null; }
}
function walk(root, budget = { left: 50000 }) {
  const files = [];
  function visit(dir, depth) {
    if (depth > 16 || budget.left <= 0) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (--budget.left < 0) break;
      if (entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (!ignored.test(entry.name)) visit(full, depth + 1); }
      else if (entry.isFile()) files.push(path.relative(root, full));
    }
  }
  visit(root, 0);
  return files;
}
function discover(roots, isPackage, primary, limit = 5000) {
  const entries = [], budget = { left: 50000 };
  for (const root of roots) {
    let items;
    try { items = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const item of items) {
      if (entries.length >= limit || budget.left <= 0) return entries;
      if (item.isSymbolicLink() || item.name.startsWith(".")) continue;
      const full = path.join(root, item.name);
      const addArchive = relative => {
        if (!isPackage(path.basename(relative)) || !safeFile(root, relative)) return;
        const id = "scan-" + hash(root + "\0" + relative).slice(0, 32);
        entries.push({ id, title: path.basename(relative).replace(/\.(tar\.gz|[^.]+)$/i, ""), file: path.basename(relative), relative, root, source: null, steamAppId: null, description: "", platform: null, discovered: true });
      };
      if (item.isFile()) { if (root !== primary) addArchive(item.name); continue; }
      if (!item.isDirectory() || ignored.test(item.name)) continue;
      const files = walk(full, budget);
      const candidates = files.filter(f => /\.exe$/i.test(f) && !helper.test(path.basename(f)));
      const preferred = candidates.filter(f => comparable(path.basename(f, ".exe")) === comparable(item.name));
      // A folder is one installation, not one title per helper executable.
      const executable = preferred.length === 1 ? preferred[0] : candidates.length === 1 ? candidates[0] : null;
      if (executable) {
        const id = "folder-" + hash(root + "\0" + item.name).slice(0, 32);
        const label = item.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "-").slice(0, 100).replace(/^\.+/, "") || "Game";
        entries.push({ id, title: item.name, file: "Ark-" + label + "-" + id.slice(-8) + ".tar.gz", root, folder: item.name, source: null, steamAppId: null, description: "Detected installation: " + executable, platform: "Windows", discovered: true });
      } else {
        for (const relative of files) {
          if (entries.length >= limit) break;
          // Only archive packages, not unknown/ambiguous executables buried in directories.
          if (!/\.(exe|msi)$/i.test(relative)) addArchive(path.join(item.name, relative));
        }
      }
    }
  }
  return entries;
}
function folderFiles(root, folder) {
  const dir = path.join(root, folder);
  if (!within(root, dir) || fs.lstatSync(dir).isSymbolicLink() || fs.realpathSync(dir) !== dir) throw Error("Invalid installation folder.");
  // Packaging includes all regular files, including redistributables. No symlinks.
  const result = [];
  function visit(current, depth) {
    if (depth > 32 || result.length > 100000) throw Error("Installation exceeds archive limits.");
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (/[\\/:*?"<>|\x00-\x1f]/.test(entry.name) || /[. ]$/.test(entry.name)) throw Error("Unsupported archive filename.");
      if (entry.isDirectory()) visit(file, depth + 1);
      else if (entry.isFile()) {
        const rel = path.relative(root, file), info = safeFile(root, rel);
        // Keep zero-byte files too, without following a link.
        const stat = fs.lstatSync(file);
        if (!info && stat.size !== 0) throw Error("Installation changed during scan.");
        if (/[\\\x00-\x1f]/.test(entry.name) || entry.name === "..") throw Error("Unsupported archive filename.");
        result.push({ rel, size: stat.size, mtime: stat.mtimeMs });
      }
    }
  }
  visit(dir, 0);
  return result.sort((a,b) => a.rel.localeCompare(b.rel));
}
function cacheInfo(root, folder, cacheDir) {
  const files = folderFiles(root, folder);
  const bytes = files.reduce((n,f) => n + f.size, 0);
  if (!files.length || bytes > 1024 ** 4) throw Error("Installation is empty or too large.");
  const key = hash(JSON.stringify([root, folder, files]));
  return { files, bytes, file: path.join(cacheDir, key + ".tar.gz") };
}
function header(name, size, type = "0") {
  const b = Buffer.alloc(512);
  const put = (value, offset, length) => b.write(value, offset, length, "utf8");
  const oct = (n, width) => n.toString(8).padStart(width-1,"0") + "\0";
  put(name,0,100); put(oct(0o644,8),100,8); put(oct(0,8),108,8); put(oct(0,8),116,8);
  put(oct(size,12),124,12); put(oct(0,12),136,12); b.fill(32,148,156); put(type,156,1); put("ustar\0",257,6); put("00",263,2);
  put(b.reduce((a,v)=>a+v,0).toString(8).padStart(6,"0")+"\0 ",148,8); return b;
}
function paxRecord(key, value) {
  const body = key + "=" + value + "\n"; let length = Buffer.byteLength(body) + 2;
  for (;;) { const size = Buffer.byteLength(body) + String(length).length + 1; if (size === length) return Buffer.from(length+" "+body); length=size; }
}
async function archiveFolder(root, info, target, signal, progress) {
  async function* chunks() {
    let done=0;
    for (const file of info.files) {
      signal.throwIfAborted();
      const name=file.rel.split(path.sep).join("/");
      const large = file.size > 0o77777777777;
      const pax=Buffer.concat([paxRecord("path", name), ...(large ? [paxRecord("size", String(file.size))] : [])]);
      yield header("PaxHeader",pax.length,"x"); yield pax; yield Buffer.alloc((512-pax.length%512)%512);
      yield header("file",large ? 0 : file.size);
      const full=path.join(root,file.rel);
      const real=fs.realpathSync(full);
      if (!within(root,real)||real!==full||fs.lstatSync(full).isSymbolicLink()) throw Error("Installation changed.");
      const handle=await fs.promises.open(full,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
      try {
        const st=await handle.stat();
        if (!st.isFile()||st.size!==file.size||st.mtimeMs!==file.mtime) throw Error("Installation changed.");
        for await(const chunk of handle.createReadStream({autoClose:false})) { signal.throwIfAborted(); done+=chunk.length; progress(done); yield chunk; }
        const after=await handle.stat();
        if(after.size!==file.size||after.mtimeMs!==file.mtime) throw Error("Installation changed.");
      } finally { await handle.close(); }
      yield Buffer.alloc((512-file.size%512)%512);
    }
    yield Buffer.alloc(1024);
  }
  await pipeline(Readable.from(chunks()),createGzip({level:1}),fs.createWriteStream(target,{flags:"wx",mode:0o600}),{signal});
}
module.exports={discover,safeFile,within,cacheInfo,archiveFolder};
