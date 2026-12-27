// ArkV2 does not use a bundled shared secret or upstream build authentication.
function generateAuthHeaders() { return {}; }
async function authenticatedFetch(url, options = {}) {
  const { API_URL } = require("./config");
  const target = new URL(url, API_URL);
  if (target.origin !== API_URL) throw new Error("Server origin does not match ArkV2 configuration.");
  return fetch(target, { ...options, redirect: "error" });
}
function startServerTimeSync() {}
module.exports = { generateAuthHeaders, authenticatedFetch, startServerTimeSync };
