const { isTrustedIpcSender } = require("../core/security");

// Opt-in CI smoke test: the ordinary renderer signals only after its startup
// splash is gone. Verify the actual BrowserWindow is visible and the first-run
// screen was committed, not merely that the local HTML server answers.
function registerStartupSmokeTest({
  app,
  ipcMain,
  argv = process.argv,
  timeoutMs = 90000,
}) {
  const smoke = argv.includes("--arkv2-smoke-test");
  let done = false;
  let timer;
  const finish = (ok, message) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    console.log(`[ArkV2 smoke] ${ok ? "PASS" : "FAIL"}: ${message}`);
    app.exit(ok ? 0 : 1);
  };
  if (smoke)
    timer = setTimeout(() => finish(false, "renderer did not become ready"), timeoutMs);
  ipcMain.on("arkv2-startup-ready", async event => {
    if (!isTrustedIpcSender(event)) return;
    console.log("[ArkV2] Renderer startup complete");
    if (!smoke || done) return;
    try {
      const { BrowserWindow } = require("electron");
      const win = BrowserWindow.fromWebContents(event.sender);
      // Give React one frame to finish its post-splash commit.
      await new Promise(resolve => setTimeout(resolve, 300));
      const ready = await event.sender.executeJavaScript(
        `(() => {
          const logo = document.querySelector('[data-arkv2-brand]');
          return Boolean(document.documentElement.dataset.arkv2Ready === 'true' &&
            document.querySelector('[data-arkv2-screen="welcome"]') &&
            !document.querySelector('#initial-loader[data-failed="true"]') &&
            logo?.complete && logo.naturalWidth === 512 &&
            new URL(logo.currentSrc).pathname === '/icon.png' &&
            new URL(logo.currentSrc).search === '?brand=ark-v1');
        })()`
      );
      if (!ready || !win?.isVisible()) {
        finish(false, "first-run UI or native window not ready");
        return;
      }
      const servicesReady = await event.sender.executeJavaScript(`(async () => {
        const waitFor = async (predicate) => {
          const until = Date.now() + 20000;
          while (Date.now() < until) {
            if (predicate()) return true;
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          return false;
        };
        document.querySelector('[data-arkv2-welcome-complete]')?.click();
        if (!(await waitFor(() => document.querySelector('a[href="#/services"], a[href="/services"]')))) return false;
        location.hash = '#/services';
        if (!(await waitFor(() => document.querySelector('[data-arkv2-screen="services"]') &&
          document.querySelector('[data-arkv2-service="cloudSaves"][data-service-state="planned"]') &&
          document.querySelector('[data-arkv2-service="achievements"][data-service-state="planned"]') &&
          document.querySelector('[data-arkv2-service="organization"][data-service-state="available"]') &&
          document.querySelector('[data-arkv2-service="serverCatalog"][data-service-state="available"]')))) return false;
        location.hash = '#/server-catalog';
        return waitFor(() => document.querySelector('[data-arkv2-screen="server-catalog"]') &&
          document.querySelector('[data-arkv2-catalog-signin]') &&
          typeof window.electron?.arkCatalog?.start === 'function');
      })()`);
      finish(
        Boolean(servicesReady),
        "first-run UI, bundled ArkV2 logo and Services and server catalog pages without a server"
      );
    } catch (error) {
      finish(false, error.message);
    }
  });
}
module.exports = { registerStartupSmokeTest };
