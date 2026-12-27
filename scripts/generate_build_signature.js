// Legacy filename retained for packagers; metadata is not an API credential.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const version = require("../package.json").version;
const metadata = { buildId: crypto.randomUUID(), version, timestamp: Date.now() };
fs.writeFileSync(path.join(__dirname, "../electron/build-signature.json"), JSON.stringify(metadata, null, 2));
console.log("ArkV2 build metadata created:", metadata.buildId);
