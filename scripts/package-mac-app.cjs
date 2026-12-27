// Build a standalone, Finder-launchable macOS desktop preview without compiling
// Rust, Python or Swift helpers. The full dist-mac command remains available.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const ROOT = path.resolve(__dirname, "..");

function createDesktopConfig(base, { output = "dist/desktop" } = {}) {
  const config = JSON.parse(JSON.stringify(base));
  config.appId = "com.arkv2.desktop";
  config.productName = "ArkV2";
  config.directories.output = output;
  config.extraMetadata = { ...config.extraMetadata, arkv2NativeHelpers: false };
  config.mac = {
    ...config.mac,
    identity: "-",
    hardenedRuntime: false,
    notarize: false,
    target: ["dmg"],
    extraResources: [
      { from: "readme/logo/png/ascendara_512x.png", to: "icon.png" },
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
  const config = createDesktopConfig(pkg.build);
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
  console.log(
    "ArkV2 desktop preview is in dist/desktop. Native helper-dependent features require the full dist-mac build."
  );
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
