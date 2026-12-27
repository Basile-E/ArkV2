import { API_URL } from "@/config/api";

// One configured server; legacy consumers still use the api field.
let currentStatus = { ok: null, noInternet: false, api: { ok: null } };
let pending, timer;
const subscribers = new Set();

export function checkServerStatus() {
  if (!pending) pending = (async () => {
    try {
      const result = await window.electron.requestAscendaraService(API_URL + "/", {
        method: "GET", headers: { Accept: "application/json" }, timeout: 5000
      });
      const data = JSON.parse(result.data);
      const ok = result.ok && data.service === "ArkV2";
      currentStatus = { ok, noInternet: false, api: { ok, data } };
    } catch {
      currentStatus = { ok: false, noInternet: false, api: { ok: false, error: "ArkV2 server unavailable" } };
    }
    for (const callback of subscribers) callback(currentStatus);
    return currentStatus;
  })().finally(() => { pending = null; });
  return pending;
}
export function subscribeToStatus(callback) {
  subscribers.add(callback);
  return () => subscribers.delete(callback);
}
export function startStatusCheck(interval = 180000) {
  clearInterval(timer);
  checkServerStatus();
  timer = setInterval(() => { if (!document.hidden) checkServerStatus(); }, interval);
  return () => clearInterval(timer);
}
export const getCurrentStatus = () => currentStatus;
