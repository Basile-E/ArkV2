// No usage data is sent even if legacy callers still invoke this module.
function sendAnalyticsEvent() {}
function trackDownloadOutcome() {}
function linkProvider(link) {
  try { return new URL(link).hostname.replace(/^www\./, ""); }
  catch { return "unknown"; }
}
module.exports = { sendAnalyticsEvent, linkProvider, trackDownloadOutcome };
