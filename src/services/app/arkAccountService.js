import { useSyncExternalStore } from "react";
import { API_URL } from "@/config/api";

// A session belongs only to the configured ArkV2 origin and remains in memory.
let currentSession = null;
const listeners = new Set();
const subscribe = callback => { listeners.add(callback); return () => listeners.delete(callback); };
const getSession = () => currentSession;
export function setArkSession(value) { currentSession = value; for (const listener of listeners) listener(); }
export function useArkSession() { return useSyncExternalStore(subscribe, getSession); }
export async function arkRequest(path, { method = "GET", data, token } = {}) {
  if (globalThis.window?.electron?.arkApiRequest) return window.electron.arkApiRequest(path, { method, data, token });
  const response = await fetch(API_URL + path, {
    method,
    headers: {
      ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: "Bearer " + token } : {})
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: "error", signal: AbortSignal.timeout(15000)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Server request failed.");
  return result;
}

// Separate per-server capability; no account or sign-in required.
let guestToken;
export function getCatalogToken() {
  if (guestToken) return guestToken;
  const key = "arkv2-catalog-guest:" + API_URL;
  try { guestToken = localStorage.getItem(key); } catch {}
  if (!/^guest-[a-f0-9]{64}$/.test(guestToken || "")) {
    guestToken = "guest-" + Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, "0")).join("");
    try { localStorage.setItem(key, guestToken); } catch {}
  }
  return guestToken;
}
