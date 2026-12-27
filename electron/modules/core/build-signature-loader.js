// ArkV2 packages may contain local build metadata, never a secret signature.
const fs = require("node:fs");
const path = require("node:path");
function loadBuildSignature() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, "../../build-signature.json"), "utf8")); }
  catch { return null; }
}
function getBuildSignatureHeaders() { return {}; }
module.exports = { loadBuildSignature, getBuildSignatureHeaders };
