// Telemetry is intentionally disabled in ArkV2.
export function track() {}
export function trackScreen() {}
export function identifyUser() {}
export function startAnalyticsListeners() { return () => {}; }
