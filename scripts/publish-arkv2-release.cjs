"use strict";
// Publish the two compiled desktop artifacts as one GitHub Release.
// This script uses the runner's short-lived GITHUB_TOKEN via gh. It never writes
// to the repository working tree or changes an already published release.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { resolveVersion } = require("./arkv2-version.cjs");
const TAG_PATTERN = /^v\d+\.\d+\.\d+-[a-f0-9]{8}$/;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/;
const TAG_GLOB = "v[0-9]*.[0-9]*.[0-9]*-" + "[0-9a-f]".repeat(8);
const TARGET_REPO = "Basile-E/ArkV2";

function assetFile(directory, validNames, magic) {
  const names = fs.readdirSync(directory);
  if (names.length !== 1 || !validNames.includes(names[0])) {
    throw Error("Expected exactly one version-matched file in " + directory);
  }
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
function collectAssets(root, tag) {
  if (!TAG_PATTERN.test(tag)) throw Error("Invalid ArkV2 release tag.");
  return [
    assetFile(path.join(root, "macos"), ["arm64", "x86_64"].map(arch => "ArkV2-macOS-" + tag + "-" + arch + ".zip"), Buffer.from([0x50,0x4b,0x03,0x04])),
    assetFile(path.join(root, "windows"), ["ArkV2-Server-" + tag + "-Windows-x64.exe"], Buffer.from("MZ"))
  ];
}
async function checksum(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
async function writeChecksums(root, assets) {
  const lines = [];
  for (const asset of assets) lines.push(await checksum(asset.file) + "  " + asset.name);
  const file = path.join(root, "SHA256SUMS.txt");
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return { file, name: path.basename(file), size: fs.statSync(file).size };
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
  } catch {} // No prior ArkV2 release tag (e.g. first publication).
  const changes = git(["log", "--first-parent", "--format=- %s (%h)", ...(previous ? [previous + ".." + sha] : ["-n", "20", sha])]);
  return [
    "# ArkV2 " + tag,
    "",
    tested
      ? "Ces deux applications proviennent d’un build antérieur ayant réussi les tests et les vérifications de démarrage natif dans GitHub Actions."
      : "Les deux applications ont été compilées dans GitHub Actions. Cette distribution rapide ne teste pas le démarrage des exécutables avant publication.",
    "",
    "## Télécharger",
    "- **macOS** : " + assets[0].name + " — décompresse le ZIP et ouvre l’application .app.",
    "- **Windows x64** : " + assets[1].name + " — lance directement l’exécutable portable.",
    "- **SHA256SUMS.txt** : sommes de contrôle des deux fichiers.",
    "",
    "Les données existantes sont conservées lors des mises à jour. Ces builds de développement ne sont pas signés avec un certificat de distribution Windows ou notarisés par Apple.",
    "",
    previous ? "## Modifications depuis " + previous : "## Changelog — première publication (20 commits récents maximum)",
    changes || "- Aucun nouveau commit.",
    "",
    "Commit : " + sha,
    ...(runUrl ? ["Build source : " + runUrl] : []),
    ""
  ].join("\n");
}
function checkState(release, tag, sha, assets, { complete = false, compareSize = false, draft } = {}) {
  if (!release || release.tagName !== tag || release.targetCommitish !== sha ||
      typeof release.isDraft !== "boolean" || (draft !== undefined && release.isDraft !== draft) ||
      !Array.isArray(release.assets)) throw Error("Unexpected release tag, target or state. Manual review required.");
  const expected = new Map(assets.map(asset => [asset.name, asset]));
  const seen = new Set();
  for (const asset of release.assets) {
    if (!expected.has(asset.name) || seen.has(asset.name)) throw Error("Unexpected or duplicate release asset: " + asset.name);
    seen.add(asset.name);
    if (complete && (asset.state !== "uploaded" || !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
        (compareSize && asset.size !== expected.get(asset.name).size))) {
      throw Error("Release asset was not uploaded completely: " + asset.name);
    }
  }
  if (complete && seen.size !== expected.size) throw Error("Release is missing one or more files.");
}
async function publishRelease({ root, sha, repo, gh = defaultGh, git = gitCommand, runUrl, tested = false }) {
  if (repo !== TARGET_REPO || !COMMIT_PATTERN.test(sha) || git(["rev-parse", "HEAD"]) !== sha)
    throw Error("Release must target the exact checked-out ArkV2 commit.");
  // The source may be an older checked-out version when importing an existing build.
  const version = JSON.parse(git(["show", sha + ":server/version.json"])).version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) throw Error("Source commit has no valid ArkV2 version.");
  const { tag } = resolveVersion({ env: { GITHUB_SHA: sha }, version });
  const assets = collectAssets(root, tag);
  assets.push(await writeChecksums(root, assets));
  const tagSha = safeGitTag(git, tag);
  if (tagSha && tagSha !== sha) throw Error("Release tag already points to a different commit.");
  const runGh = args => gh([...args, "--repo", repo]);
  const view = () => {
    // The REST list includes drafts for this repository's write token, unlike
    // the public get-release-by-tag endpoint. Filter each page to the exact tag.
    const raw = gh(["api", "repos/" + repo + "/releases?per_page=100", "--paginate", "--jq",
      '.[] | select(.tag_name == "' + tag + '") | {tagName:.tag_name,targetCommitish:.target_commitish,isDraft:.draft,assets:.assets} | @json']);
    const matches = raw ? raw.split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
    if (matches.length > 1) throw Error("Multiple releases use this tag. Manual review required.");
    return matches[0] || null;
  };
  let release = view();
  if (release && !release.isDraft) {
    if (tagSha !== sha) throw Error("Published release tag could not be verified against the source commit.");
    checkState(release, tag, sha, assets, { complete: true, draft: false });
    return { tag, alreadyPublished: true };
  }

  const notesFile = path.join(root, "release-notes.md");
  fs.writeFileSync(notesFile, releaseNotes({ tag, sha, assets, git, runUrl, tested }));
  if (!release) {
    runGh(["release", "create", tag, "--draft", "--target", sha, "--title", "ArkV2 " + tag, "--notes-file", notesFile]);
    release = view();
  }
  checkState(release, tag, sha, assets, { draft: true });
  // Only draft assets can be replaced when a partially uploaded job is retried.
  runGh(["release", "upload", tag, ...assets.map(asset => asset.file), "--clobber"]);
  checkState(view(), tag, sha, assets, { complete: true, compareSize: true, draft: true });
  // The release remains invisible until both binaries and their checksums exist.
  runGh(["release", "edit", tag, "--notes-file", notesFile, "--draft=false", "--latest"]);
  checkState(view(), tag, sha, assets, { complete: true, compareSize: true, draft: false });
  return { tag, alreadyPublished: false };
}
if (require.main === module) {
  const root = path.resolve(process.argv[2] || "");
  const repo = process.env.GITHUB_REPOSITORY, sha = process.env.ARKV2_RELEASE_SOURCE_SHA || process.env.GITHUB_SHA;
  const sourceRun = process.env.ARKV2_RELEASE_SOURCE_RUN_ID || process.env.GITHUB_RUN_ID;
  const runUrl = sourceRun ? "https://github.com/" + repo + "/actions/runs/" + sourceRun : undefined;
  const tested = process.env.ARKV2_RELEASE_TESTED === "1";
  if (!process.argv[2] || process.env.GITHUB_REF !== "refs/heads/arkv2/selfhost-migration") {
    console.error("ArkV2 releases are published only by the self-host migration branch workflow.");
    process.exitCode = 1;
  } else publishRelease({ root, sha, repo, runUrl, tested }).then(result => {
    console.log((result.alreadyPublished ? "Release already published: " : "Published release: ") + "https://github.com/" + repo + "/releases/tag/" + result.tag);
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { collectAssets, writeChecksums, releaseNotes, checkState, publishRelease };
