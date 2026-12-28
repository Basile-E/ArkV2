import { fixAnimationClock } from "@/lib/animationClock.js";
import { initializeConsole } from "@/lib/consoleIntro.js";
import { loadPlugins } from "@/lib/plugins.js";
import { afterBoot } from "@/lib/loadGate";

import ReactDOM from "react-dom/client";
import App from "./app";
import "./app.css";
import "./i18n";

export function startRenderer() {
  fixAnimationClock();
  initializeConsole();
  ReactDOM.createRoot(document.getElementById("root"), {
    onUncaughtError: error => window.__ARKV2_BOOT__?.fail(error.message),
  }).render(<App />);
  afterBoot()
    .then(() => loadPlugins())
    .catch(error => console.error("[Plugins] Could not load plugins", error));
}
