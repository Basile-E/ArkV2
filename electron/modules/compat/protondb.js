/**
 * ProtonDB Module
 * Looks up a Steam game's ProtonDB rating and its Steam Deck verification.
 */

const axios = require("axios");
const { ipcMain } = require("electron");

const REQUEST_TIMEOUT_MS = 10000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const TIERS = new Set(["platinum", "gold", "silver", "bronze", "borked", "pending"]);
// Steam's resolved_category values
const DECK_CATEGORIES = { 1: "unsupported", 2: "playable", 3: "verified" };

const http = axios.create({
  timeout: REQUEST_TIMEOUT_MS,
  headers: { "User-Agent": "ArkV2" },
});

// Per-session results, including misses, keyed by app ID
const cache = new Map();

async function fetchProtonDb(appId) {
  try {
    const { data } = await http.get(
      `https://www.protondb.com/api/v1/reports/summaries/${appId}.json`
    );
    if (!TIERS.has(data?.tier)) return null;
    return {
      tier: data.tier,
      trendingTier: TIERS.has(data.trendingTier) ? data.trendingTier : null,
      confidence: typeof data.confidence === "string" ? data.confidence : null,
      total: Number.isFinite(data.total) ? data.total : 0,
    };
  } catch {
    // ProtonDB answers 404 for games without reports
    return null;
  }
}

async function fetchDeckStatus(appId) {
  try {
    const { data } = await http.get(
      "https://store.steampowered.com/saleaction/ajaxgetdeckappcompatibilityreport",
      { params: { nAppID: appId } }
    );
    return DECK_CATEGORIES[data?.results?.resolved_category] || null;
  } catch {
    return null;
  }
}

async function fetchControllerSupport(appId) {
  try {
    const { data } = await http.get("https://store.steampowered.com/api/appdetails", {
      params: { appids: appId, filters: "categories" }
    });
    const categories = data?.[appId]?.data?.categories;
    if (!Array.isArray(categories)) return null;
    if (categories.some(category => category.id === 28)) return "full";
    if (categories.some(category => category.id === 18)) return "partial";
  } catch {}
  return null;
}

async function getRating(appId) {
  const cached = cache.get(appId);
  if (cached && cached.expires > Date.now()) return cached.value;

  const [protondb, deck, controllerSupport] = await Promise.all([
    fetchProtonDb(appId),
    fetchDeckStatus(appId),
    fetchControllerSupport(appId),
  ]);
  const value = protondb || deck || controllerSupport ? { appId, protondb, deck, controllerSupport } : null;
  if (cache.size >= 1000) cache.delete(cache.keys().next().value);
  cache.set(appId, { value, expires: Date.now() + (value ? CACHE_TTL_MS : 60 * 1000) });
  return value;
}

// A name lookup does not use the former Ascendara Steam proxy. Only an
// unambiguous exact normalized title can be matched automatically.
const normalizeTitle = title => title.replace(/[™®©]/g, "").normalize("NFKC").toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const nameCache = new Map();
async function findSteamAppId(title) {
  if (typeof title !== "string" || !title.trim() || title.length > 200) return null;
  const normalized = normalizeTitle(title);
  if (!normalized) return null;
  const cached = nameCache.get(normalized);
  if (cached?.expires > Date.now()) return cached.id;
  let id = null;
  try {
    const { data } = await http.get("https://store.steampowered.com/api/storesearch/", {
      params: { term: title, l: "english", cc: "US" }
    });
    const exact = new Set((Array.isArray(data?.items) ? data.items : [])
      .filter(item => typeof item.name === "string" && normalizeTitle(item.name) === normalized &&
        (!item.type || item.type === "app") && Number.isSafeInteger(Number(item.id)) && Number(item.id) > 0)
      .map(item => Number(item.id)));
    if (exact.size === 1) id = [...exact][0];
  } catch {}
  if (nameCache.size >= 1000) nameCache.delete(nameCache.keys().next().value);
  nameCache.set(normalized, { id, expires: Date.now() + (id ? CACHE_TTL_MS : 60 * 1000) });
  return id;
}

function registerProtonDbHandlers() {
  ipcMain.handle("protondb-find-steam-app", (_, title) => findSteamAppId(title));
  ipcMain.handle("protondb-get-rating", async (_, appId) => {
    const id = Number(appId);
    if (!Number.isInteger(id) || id <= 0) return null;
    try {
      return await getRating(id);
    } catch (error) {
      console.error("[ProtonDB] getRating IPC error:", error.message);
      return null;
    }
  });
}

module.exports = {
  getRating,
  findSteamAppId,
  registerProtonDbHandlers,
};
