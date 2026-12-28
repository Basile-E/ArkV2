// Build a standalone, Finder-launchable macOS desktop preview without compiling
// Rust, Python or Swift helpers. The full dist-mac command remains available.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const ROOT = path.resolve(__dirname, "..");
const { resolveVersion } = require("./arkv2-version.cjs");

function createDesktopConfig(base, { output = "dist/desktop", release = resolveVersion() } = {}) {
  const config = JSON.parse(JSON.stringify(base));
  config.appId = "com.arkv2.desktop";
  config.productName = "ArkV2";
  config.directories.output = output;
  config.extraMetadata = { ...config.extraMetadata, arkv2NativeHelpers: false, arkv2ReleaseTag: release.tag };
  config.mac = {
    ...config.mac,
    identity: "-",
    hardenedRuntime: false,
    notarize: false,
    target: ["dmg"],
    artifactName: "ArkV2-" + release.tag + "-macOS-${arch}.${ext}",
    extraResources: [
      { from: "src/public/icon.png", to: "icon.png" },
      { from: "THIRD_PARTY_NOTICES.md", to: "THIRD_PARTY_NOTICES.md" },
    ],
  };
  // Use electron-builder's default DMG background instead of the upstream art.
  delete config.dmg.background;
  return config;
}

function runNode(script, args = []) {
  const result = spawnSync(process.execPath, [path.join(ROOT, script), ...args], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${script} exited with ${result.status ?? result.signal}`);
}

function main(argv = process.argv.slice(2)) {
  if (process.platform !== "darwin")
    throw new Error(
      "Run this command on macOS, or download the macOS artifact from GitHub Actions."
    );
  if (argv.some(arg => arg !== "--dmg"))
    throw new Error("Usage: yarn dist-mac-app [--dmg]");
  if (!["arm64", "x64"].includes(process.arch))
    throw new Error(`Unsupported architecture: ${process.arch}`);
  const pkg = require("../package.json");
  const release = resolveVersion();
  const output = path.join("dist", "desktop", release.tag);
  const config = createDesktopConfig(pkg.build, { output, release });
  const configFile = path.join(ROOT, ".cache", "arkv2-mac-builder.json");
  fs.mkdirSync(path.dirname(configFile), { recursive: true });
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
  runNode("node_modules/vite/bin/vite.js", ["build"]);
  runNode("scripts/generate_build_signature.js");
  runNode("node_modules/electron-builder/cli.js", [
    "--config",
    configFile,
    "--mac",
    ...(argv.includes("--dmg") ? ["dmg"] : ["--dir"]),
    `--${process.arch}`,
    "--publish",
    "never",
  ]);
  const outputDir = path.join(ROOT, output);
  const candidates = fs.readdirSync(outputDir, { withFileTypes: true })
    .filter(item => item.isDirectory() && /^mac(?:-|$)/.test(item.name))
    .map(item => path.join(outputDir, item.name, "ArkV2.app")).filter(file => fs.existsSync(file));
  if (candidates.length !== 1) throw Error("Expected one packaged ArkV2.app bundle.");
  const named = path.join(path.dirname(candidates[0]), "ArkV2-" + release.tag + ".app");
  fs.renameSync(candidates[0], named);
  console.log("ArkV2 desktop preview: " + named + ". Native helper-dependent features require the full dist-mac build.");
}
if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
module.exports = { createDesktopConfig };
