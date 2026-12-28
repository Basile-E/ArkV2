"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { collectAssets, writeChecksums, releaseNotes, publishRelease } = require("../scripts/publish-arkv2-release.cjs");
const { resolveVersion } = require("../scripts/arkv2-version.cjs");
const sha = "0123456789abcdef0123456789abcdef01234567";
const tag = resolveVersion({ env: { GITHUB_SHA: sha } }).tag;
const previous = "v0.1.0-abcdef01";
const repo = "Basile-E/ArkV2";
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ark-release-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "macos")); fs.mkdirSync(path.join(root, "windows"));
  const mac = path.join(root, "macos", "ArkV2-macOS-" + tag + "-arm64.zip");
  const win = path.join(root, "windows", "ArkV2-Server-" + tag + "-Windows-x64.exe");
  fs.writeFileSync(mac, Buffer.concat([Buffer.from([0x50,0x4b,0x03,0x04]), Buffer.from("synthetic archive fixture")]));
  fs.writeFileSync(win, "MZ synthetic executable fixture");
  return { root, mac, win };
}
function fakeGit({ tagSha = null, hasPrevious = true } = {}) {
  const calls = [];
  const git = args => {
    calls.push(args);
    if (args[0] === "rev-parse" && args[1] === "HEAD") return sha;
    if (args[0] === "rev-parse") { if (!tagSha) throw Error("unknown tag"); return tagSha; }
    if (args[0] === "show") { assert.equal(args[1],sha+":server/version.json"); return JSON.stringify(require("../server/version.json")); }
    if (args[0] === "describe") { if (!hasPrevious) throw Error("no previous release"); return previous; }
    if (args[0] === "log") return "- Add LAN connection (01234567)\n- Release workflow (abcdef01)";
    throw Error("Unexpected git call: " + args.join(" "));
  };
  return { git, calls };
}
function fakeGh({ release = null, interrupt = false, missing = false } = {}) {
  const calls = [];
  let state = release;
  const gh = args => {
    calls.push(args);
    if (args[0] === "api") {
      assert.equal(args[1], "repos/" + repo + "/releases?per_page=100");
      assert.ok(args[4].includes(tag));
      return state ? JSON.stringify(state) : "";
    }
    const [command, subcommand, target] = args;
    assert.equal(command, "release"); assert.equal(target, tag);
    assert.deepEqual(args.slice(-2), ["--repo", repo]);
    if (subcommand === "create") {
      assert.equal(state, null);
      assert.ok(args.includes("--draft"));
      assert.equal(args[args.indexOf("--target") + 1], sha);
      state = { tagName: tag, targetCommitish: sha, isDraft: true, assets: [] };
    } else if (subcommand === "upload") {
      assert.equal(state.isDraft, true);
      if (interrupt) throw Error("Upload interrupted.");
      state.assets = args.slice(3, args.indexOf("--clobber")).map(file => ({ name: path.basename(file), size: fs.statSync(file).size, state: "uploaded" }));
      if (missing) state.assets.pop();
    } else if (subcommand === "edit") {
      assert.equal(state.isDraft, true);
      assert.equal(state.assets.length, 3);
      assert.ok(args.includes("--draft=false"));
      assert.ok(args.includes("--latest"));
      state.isDraft = false;
    } else throw Error("Unexpected gh call: " + args.join(" "));
    return "";
  };
  return { gh, calls, state: () => state };
}

test("only both exact versioned binaries are accepted, with SHA256 checksums", async t => {
  const f = fixture(t);
  const assets = collectAssets(f.root, tag);
  assert.deepEqual(assets.map(a => a.file), [f.mac, f.win]);
  const manifest = await writeChecksums(f.root, assets);
  const content = fs.readFileSync(manifest.file, "utf8");
  for (const asset of assets) assert.ok(content.includes(crypto.createHash("sha256").update(fs.readFileSync(asset.file)).digest("hex") + "  " + asset.name));
  fs.writeFileSync(path.join(f.root, "windows", "unexpected.txt"), "not an asset");
  assert.throws(() => collectAssets(f.root, tag), /exactly one/);
  fs.unlinkSync(path.join(f.root, "windows", "unexpected.txt"));
  fs.writeFileSync(f.win, "not a portable exe");
  assert.throws(() => collectAssets(f.root, tag), /header/);
  fs.unlinkSync(f.win);
  assert.throws(() => collectAssets(f.root, tag), /exactly one/);
  assert.throws(() => collectAssets(f.root, "v0.1.0-dirty"), /Invalid ArkV2/);
});
test("changelog starts at previous ArkV2 tag, first publication is bounded", t => {
  const f = fixture(t), assets = collectAssets(f.root, tag);
  const g = fakeGit();
  let notes = releaseNotes({ tag, sha, assets, git: g.git, runUrl: "https://github.com/" + repo + "/actions/runs/123" });
  assert.match(notes, /Modifications depuis v0.1.0-abcdef01/);
  assert.match(notes, /Add LAN connection/);
  assert.match(notes, /ne teste pas le démarrage/);
  assert.match(releaseNotes({tag,sha,assets,git:g.git,tested:true}),/réussi les tests/);
  assert.match(notes, /actions\/runs\/123/);
  assert.ok(g.calls.find(call => call[0] === "log").includes(previous + ".." + sha));
  const first = fakeGit({hasPrevious:false});
  notes = releaseNotes({tag,sha,assets,git:first.git});
  assert.match(notes, /première publication/);
  assert.deepEqual(first.calls.find(call => call[0] === "log").slice(-3), ["-n","20",sha]);
});
test("new release is created as draft, uploads both binaries and checksums, then becomes latest", async t => {
  const f = fixture(t), g = fakeGit(), h = fakeGh();
  const result = await publishRelease({root:f.root,sha,repo,git:g.git,gh:h.gh});
  assert.equal(result.tag, tag);
  assert.equal(result.alreadyPublished,false);
  assert.deepEqual(h.calls.filter(c=>c[0]==="release").map(c=>c[1]), ["create","upload","edit"]);
  assert.equal(h.state().isDraft,false);
  assert.equal(h.state().assets.length,3);
  assert.match(fs.readFileSync(path.join(f.root,"release-notes.md"),"utf8"), /Modifications depuis/);
});
test("interrupted or incomplete upload never publishes a partial release", async t => {
  const f=fixture(t),g=fakeGit();
  for(const options of [{interrupt:true},{missing:true}]) {
    const h=fakeGh(options);
    await assert.rejects(() => publishRelease({root:f.root,sha,repo,git:g.git,gh:h.gh}), /interrupted|missing/);
    assert.equal(h.state().isDraft,true);
    assert.ok(!h.calls.some(c=>c[1]==="edit"));
  }
});
test("rerunning an existing draft resumes safely, published releases stay unchanged", async t => {
  const f=fixture(t),g=fakeGit();
  const h=fakeGh({release:{tagName:tag,targetCommitish:sha,isDraft:true,assets:[]}});
  await publishRelease({root:f.root,sha,repo,git:g.git,gh:h.gh});
  assert.deepEqual(h.calls.filter(c=>c[0]==="release").map(c=>c[1]), ["upload","edit"]);
  const already=fakeGh({release:h.state()});
  const result=await publishRelease({root:f.root,sha,repo,git:fakeGit({tagSha:sha}).git,gh:already.gh});
  assert.equal(result.alreadyPublished,true);
  assert.ok(already.calls.every(c=>c[0]==="api"));
});
test("wrong commit or unrelated release assets stop publication without edits", async t => {
  const f=fixture(t), h=fakeGh();
  await assert.rejects(() => publishRelease({root:f.root,sha,repo,git:fakeGit({tagSha:"a".repeat(40)}).git,gh:h.gh}), /different commit/);
  assert.equal(h.calls.length,0);
  const conflict=fakeGh({release:{tagName:tag,targetCommitish:sha,isDraft:true,assets:[{name:"unrelated.exe"}]}});
  await assert.rejects(() => publishRelease({root:f.root,sha,repo,git:fakeGit().git,gh:conflict.gh}), /Unexpected/);
  assert.ok(conflict.calls.every(c=>c[0]==="api"));
});
