/**
 * Authentication Helper Utility
 * Provides a consistent way to make authenticated API requests
 * Uses time-based HMAC signatures that rotate every hour
 */
import { API_URL } from "@/config/api";

export function getClientVersionHeaders() {
  return typeof __APP_VERSION__ === "string"
    ? { "X-ArkV2-Version": __APP_VERSION__ }
    : {};
}

export async function getUserAuthHeaders(user, forceRefresh = false) {
  if (!user || typeof user.getIdToken !== "function") {
    throw new Error("Sign in to access your Ascend account.");
  }
  const token = await user.getIdToken(forceRefresh);
  return {
    ...getClientVersionHeaders(),
    Authorization: `Bearer ${token}`,
  };
}

export async function userAuthenticatedFetch(user, url, options = {}) {
  const target = new URL(url, API_URL);
  if (target.origin !== new URL(API_URL).origin) {
    throw new Error("Account credentials may only be sent to the ArkV2 API.");
  }
  const send = async forceRefresh => {
    const headers = new Headers(options.headers);
    const authHeaders = await getUserAuthHeaders(user, forceRefresh);
    for (const [name, value] of Object.entries(authHeaders)) headers.set(name, value);
    return fetch(target.href, { ...options, headers, redirect: "error" });
  };
  let response = await send(false);
  if (response.status === 401) response = await send(true);
  if (response.status === 426) {
    window.dispatchEvent(new CustomEvent("ascendara:update-required"));
  }
  return response;
}

/**
 * Get authentication token from API
 * @returns {Promise<string>} JWT token
 */
export async function getAuthToken() {
  throw new Error("Legacy app tokens are unavailable in ArkV2.");
}

/**
 * Make authenticated API request
 * @param {string} url - API endpoint URL
 * @param {Object} options - Fetch options
 * @returns {Promise<Response>}
 */
export async function authenticatedFetch(url, options = {}) {
  const authHeaders = await window.electron.getAuthHeaders();

  const mergedOptions = {
    ...options,
    headers: {
      ...options.headers,
      ...authHeaders,
      ...getClientVersionHeaders(),
    },
  };

  const target = new URL(url, API_URL);
  if (target.origin !== API_URL) throw new Error("Unexpected ArkV2 server origin");
  return fetch(target, { ...mergedOptions, redirect: "error" });
}
