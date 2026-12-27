// Keep this module independent of React and all native-dependent imports.
// An ordinary Chrome tab cannot use the privileged desktop IPC bridge.
if (!window.electron?.hasAdmin || !window.electron?.getSettings) {
  const desktop = /Electron\//.test(navigator.userAgent);
  window.__ARKV2_BOOT__?.fail(
    desktop
      ? "The Electron preload bridge did not initialize. Check the ArkV2 debug log."
      : "ArkV2 is a desktop application. Open ArkV2.app in Finder, or run yarn start from the project directory. A normal browser cannot access Electron's local library.",
    desktop ? "ArkV2 preload failed" : "Open ArkV2 on your Mac"
  );
} else {
  import("./renderer.jsx")
    .then(({ startRenderer }) => startRenderer())
    .catch(error => {
      console.error("[ArkV2] Renderer startup failed:", error);
      window.__ARKV2_BOOT__?.fail(error?.message || String(error));
    });
}
