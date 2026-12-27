// Runtime-configured in Electron; Vite's standalone browser uses the local default.
export const API_URL = globalThis.window?.electron?.getArkServerUrl?.() || "http://127.0.0.1:8787";
export const PROJECT_URL = "https://github.com/Basile-E/ArkV2";
