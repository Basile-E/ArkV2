"use strict";
// Publish each successful platform independently, under the exact source tag.
// A one-platform release is a prerelease; it becomes a normal release when both
// packages are present. Never replace a successfully uploaded executable.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { resolveVersion } = require("./arkv2-version.cjs");
const TAG_PATTERN = /^v\d+\.\d+\.\d+-[a-f0-9]{8}$/;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/;
const TAG_GLOB = "v[0-9]*.[0-9]*.[0-9]*-" + "[0-9a-f]".repeat(8);
const TARGET_REPO = "Basile-E/ArkV2";
const PLATFORMS = ["macos", "windows"];

function validNames(tag, platform) {
  return platform === "macos"
    ? ["arm64", "x86_64"].map(arch => "ArkV2-macOS-" + tag + "-" + arch + ".zip")
    : ["ArkV2-Server-" + tag + "-Windows-x64.exe"];
}
function assetFile(directory, valid, magic) {
  const names = fs.readdirSync(directory);
  if (names.length !== 1 || !valid.includes(names[0])) throw Error("Expected exactly one version-matched file in " + directory);
  const file = path.join(directory, names[0]);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size <= magic.length) throw Error("Invalid release file: " + file);
  const fd = fs.openSync(file, "r");
  try {
    const header = Buffer.alloc(magic.length);
    fs.readSync(fd, header, 0, header.length, 0);
    if (!header.equals(magic)) throw Error("Invalid release file header: " + file);
  } finally { fs.closeSync(fd); }
  return { file, name: names[0], size: stat.size };
}
function collectAssets(root, tag, platforms = PLATFORMS) {
  if (!TAG_PATTERN.test(tag)) throw Error("Invalid ArkV2 release tag.");
  if (!platforms.length || new Set(platforms).size !== platforms.length || platforms.some(p => !PLATFORMS.includes(p)))
    throw Error("Invalid platform selection.");
  return platforms.map(p => assetFile(path.join(root,p), validNames(tag,p), p === "macos" ? Buffer.from([0x50,0x4b,0x03,0x04]) : Buffer.from("MZ")));
}
async function checksum(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
async function writeChecksums(root, assets) {
  const result = [];
  for (const asset of assets) {
    asset.digest = "sha256:" + await checksum(asset.file);
    const file = path.join(root, asset.name + ".sha256");
    fs.writeFileSync(file, asset.digest.slice(7) + "  " + asset.name + "\n");
    result.push({ file, name: path.basename(file), size: fs.statSync(file).size, digest: "sha256:" + await checksum(file) });
  }
  return result;
}
function gitCommand(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function defaultGh(args) {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function safeGitTag(git, tag) {
  try { return git(["rev-parse", "--verify", "refs/tags/" + tag + "^{commit}"]); }
  catch { return null; }
}
function releaseNotes({ tag, sha, assets, git = gitCommand, runUrl, tested = false }) {
  let previous = "";
  try {
    const candidate = git(["describe", "--tags", "--first-parent", "--abbrev=0", "--match", TAG_GLOB, sha + "^"]);
    if (TAG_PATTERN.test(candidate)) previous = candidate;
  } catch {}
  const changes = git(["log", "--first-parent", "--format=- %s (%h)", ...(previous ? [previous + ".." + sha] : ["-n", "20", sha])]);
  const mac = assets.find(a => validNames(tag,"macos").includes(a.name));
  const win = assets.find(a => validNames(tag,"windows").includes(a.name));
  return [
    "# ArkV2 " + tag, "",
    tested ? "Les fichiers proviennent d’un build antérieur ayant réussi les tests et les vérifications de démarrage natif." :
      "Distribution rapide : les exécutables sont compilés, sans test de démarrage bloquant.",
    "",
    "## Télécharger",
    "- **macOS** : " + (mac ? mac.name + " — décompresse le ZIP et ouvre l’application .app." : "Pas encore disponible pour ce commit."),
    "- **Windows x64** : " + (win ? win.name + " — lance directement l’exécutable portable." : "Pas encore disponible pour ce commit."),
    "- Chaque fichier possède sa somme de contrôle SHA-256 (.sha256).",
    "",
    ...(mac && win ? [] : ["Cette préversion sera complétée si le build de l’autre plateforme réussit.", ""]),
    "Les builds de développement ne sont pas signés avec un certificat de distribution Windows ou notarisés par Apple.", "",
    previous ? "## Modifications depuis " + previous : "## Changelog — première publication (20 commits récents maximum)",
    changes || "- Aucun nouveau commit.", "", "Commit : " + sha,
    ...(runUrl ? ["Build source : " + runUrl] : []), ""
  ].join("\n");
}
function checkState(release, tag, sha) {
  const names = PLATFORMS.flatMap(p => validNames(tag,p));
  const allowed = new Set([...names,...names.map(n=>n+".sha256")]);
  if (!release || release.tagName !== tag || release.targetCommitish !== sha ||
      typeof release.isDraft !== "boolean" || typeof release.isPrerelease !== "boolean" ||
      !Array.isArray(release.assets)) throw Error("Unexpected release tag, target or state. Manual review required.");
  const seen = new Set();
  for (const asset of release.assets) {
    if (!allowed.has(asset.name) || seen.has(asset.name)) throw Error("Unexpected or duplicate release asset: " + asset.name);
    seen.add(asset.name);
  }
  if (validNames(tag,"macos").every(n=>seen.has(n))) throw Error("Release contains multiple macOS architectures; manual review required.");
}
function uploaded(asset) {
  return asset?.state === "uploaded" && Number.isSafeInteger(asset.size) && asset.size > 0;
}
function verifyUploaded(asset, expected) {
  if (!uploaded(asset) || asset.size !== expected.size || (asset.digest && asset.digest !== expected.digest))
    throw Error("Release asset does not match local file: " + expected.name);
}
function availableBinaries(release, tag) {
  return PLATFORMS.flatMap(p => validNames(tag,p)).flatMap(name => {
    const file = release.assets.find(a=>a.name===name);
    const sum = release.assets.find(a=>a.name===name+".sha256");
    return uploaded(file) && uploaded(sum) ? [file] : [];
  });
}
async function publishRelease({ root, sha, repo, platforms = PLATFORMS, gh = defaultGh, git = gitCommand, runUrl, tested = false }) {
  if (repo !== TARGET_REPO || !COMMIT_PATTERN.test(sha) || git(["rev-parse", "HEAD"]) !== sha)
    throw Error("Release must target the exact checked-out ArkV2 commit.");
  const version = JSON.parse(git(["show", sha + ":server/version.json"])).version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) throw Error("Source commit has no valid ArkV2 version.");
  const { tag } = resolveVersion({ env: { GITHUB_SHA: sha }, version });
  const binaries = collectAssets(root, tag, platforms);
  const files = [...binaries, ...await writeChecksums(root, binaries)];
  const tagSha = safeGitTag(git, tag);
  if (tagSha && tagSha !== sha) throw Error("Release tag already points to a different commit.");
  const runGh = args => gh([...args, "--repo", repo]);
  const view = () => {
    const raw = gh(["api", "repos/" + repo + "/releases?per_page=100", "--paginate", "--jq",
      '.[] | select(.tag_name == "' + tag + '") | {tagName:.tag_name,targetCommitish:.target_commitish,isDraft:.draft,isPrerelease:.prerelease,assets:.assets} | @json']);
    const matches = raw ? raw.split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
    if (matches.length > 1) throw Error("Multiple releases use this tag. Manual review required.");
    return matches[0] || null;
  };
  const notesFile = path.join(root, "release-notes.md");
  function writeNotes(assets) {
    fs.writeFileSync(notesFile, releaseNotes({ tag, sha, assets, git, runUrl, tested }));
  }
  let release = view();
  if (!release) {
    writeNotes(binaries);
    runGh(["release", "create", tag, "--draft", "--target", sha, "--title", "ArkV2 " + tag, "--notes-file", notesFile]);
    release = view();
  }
  checkState(release, tag, sha);
  // A published release has a real tag. Verify the current remote ref, even
  // if the sibling publisher created it after this runner checked out source.
  if (!release.isDraft) {
    let object = JSON.parse(gh(["api","repos/"+repo+"/git/ref/tags/"+tag])).object;
    for (let depth=0; object?.type === "tag" && depth<5; depth++)
      object = JSON.parse(gh(["api","repos/"+repo+"/git/tags/"+object.sha])).object;
    if (object?.type !== "commit" || object.sha !== sha) throw Error("Published release tag points to a different commit.");
  }
  const wasPublic = !release.isDraft;
  let changed = false;
  for (const file of files) {
    const existing = release.assets.find(a=>a.name===file.name);
    if (uploaded(existing)) { verifyUploaded(existing,file); continue; }
    // Only an incomplete upload from a previous attempt is replaceable.
    runGh(["release","upload",tag,file.file,...(existing ? ["--clobber"] : [])]);
    changed = true;
  }
  release = view();
  checkState(release,tag,sha);
  for (const file of files) verifyUploaded(release.assets.find(a=>a.name===file.name),file);
  const available = availableBinaries(release,tag);
  const complete = available.length === 2;
  if (!wasPublic || changed || release.isPrerelease === complete) {
    writeNotes(available);
    runGh(["release", "edit", tag, "--notes-file", notesFile, "--draft=false",
      complete ? "--prerelease=false" : "--prerelease",
      complete ? "--latest" : "--latest=false"]);
  }
  release = view();
  checkState(release,tag,sha);
  if (release.isDraft || release.isPrerelease === complete) throw Error("Release was not published with the expected status.");
  for (const file of files) verifyUploaded(release.assets.find(a=>a.name===file.name),file);
  return { tag, alreadyPublished: wasPublic && !changed, complete };
}
if (require.main === module) {
  const root = path.resolve(process.argv[2] || "");
  const repo = process.env.GITHUB_REPOSITORY, sha = process.env.ARKV2_RELEASE_SOURCE_SHA || process.env.GITHUB_SHA;
  const sourceRun = process.env.ARKV2_RELEASE_SOURCE_RUN_ID || process.env.GITHUB_RUN_ID;
  const runUrl = sourceRun ? "https://github.com/" + repo + "/actions/runs/" + sourceRun : undefined;
  const tested = process.env.ARKV2_RELEASE_TESTED === "1";
  const platforms = process.env.ARKV2_RELEASE_PLATFORMS ? process.env.ARKV2_RELEASE_PLATFORMS.split(",") : PLATFORMS;
  if (!process.argv[2] || process.env.GITHUB_REF !== "refs/heads/arkv2/selfhost-migration") {
    console.error("ArkV2 releases are published only by the self-host migration branch workflow.");
    process.exitCode = 1;
  } else publishRelease({ root, sha, repo, runUrl, tested, platforms }).then(result => {
    console.log("Published " + (result.complete ? "complete release: " : "platform prerelease: ") + "https://github.com/" + repo + "/releases/tag/" + result.tag);
  }).catch(error => {
    console.error(error.message);
    if (/403|404|Resource not accessible by integration/.test(error.message))
      console.error("GitHub may require an ArkV2-only Actions secret ARKV2_RELEASE_TOKEN with Contents and Workflows write permission for non-default-branch tags.");
    process.exitCode = 1;
  });
}
module.exports = { collectAssets, writeChecksums, releaseNotes, checkState, publishRelease };
