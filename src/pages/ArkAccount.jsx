import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { API_URL } from "@/config/api";
import { arkRequest as request, useArkSession, setArkSession } from "@/services/app/arkAccountService";
import { applyStorage, collectStorage } from "@/services/library/libraryTransferService";

// Server snapshots include organization data only, never trainer executable paths.
function safeOrganization(snapshot) {
  return { organization: Object.fromEntries(Object.entries(snapshot?.organization || {}).filter(([key, value]) => !key.startsWith("launch-with-trainer-") && typeof value === "string")) };
}
export default function ArkAccount() {
  const { t } = useTranslation();
  const session = useArkSession();
  const [serverUrl, setServerUrl] = useState(API_URL);
  const [status, setStatus] = useState(null);
  const [restarting, setRestarting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectionMessage, setConnectionMessage] = useState(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [snapshot, setSnapshot] = useState(null);
  const updateSession = setArkSession;
  const refresh = async () => {
    try { const info = await request("/health"); setStatus(info.service === "ArkV2" ? info : false); }
    catch { setStatus(false); }
  };
  useEffect(() => { refresh(); }, []);
  const run = async action => {
    setBusy(true); setMessage("");
    try { await action(); } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  const authenticate = mode => run(async () => {
    const result = await request("/ark/v1/" + mode, { method: "POST", data: { username, password } });
    updateSession(result); setPassword(""); setSnapshot(null);
    setMessage("Signed in to your ArkV2 server.");
  });
  const loadSnapshot = async () => {
    const result = await request("/ark/v1/snapshot", { token: session.token });
    setSnapshot(result);
    setMessage(result.snapshot ? "Snapshot loaded. Review the date before restoring." : "No snapshot saved.");
  };
  return (
    <div className="space-y-6 text-foreground">
      <section className="space-y-3 rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{t("arkConnection.title")}</h2>
          <span role="status" className={"rounded-full px-3 py-1 text-xs font-medium " + (status ? "bg-green-500/10 text-green-500" : "bg-muted text-muted-foreground")}>
            {t("arkConnection." + (restarting ? "reconnecting" : status === null ? "checking" : status ? "connected" : "offline"))}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">{t("arkConnection.instructions")}</p>
        <form className="flex flex-wrap gap-2" onSubmit={async event => {
          event.preventDefault();
          if (connecting || restarting) return;
          setConnecting(true); setConnectionMessage(null);
          try {
            const result = await window.electron.setArkServerUrl(serverUrl);
            setServerUrl(result.url);
            if (result.restarting) {
              setRestarting(true);
              setConnectionMessage({ text: t("arkConnection.restart", { url: result.url }) });
            } else {
              setStatus(result.info);
              setConnectionMessage({ text: t("arkConnection.success", { url: result.url }) });
            }
          } catch (error) { setConnectionMessage({ text: error.message, error: true }); }
          finally { setConnecting(false); }
        }}>
          <input aria-label="ArkV2 server URL" className="min-w-[220px] flex-1 rounded-md border bg-background p-3 text-sm" required type="text" placeholder="192.168.1.50 or http://192.168.1.50:8787" value={serverUrl} onChange={event => setServerUrl(event.target.value)} />
          <button type="submit" className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50" disabled={busy || connecting || restarting || !serverUrl.trim()}>{t(connecting ? "arkConnection.testing" : "arkConnection.test")}</button>
        </form>
        {connectionMessage && <p role={connectionMessage.error ? "alert" : "status"} className={"rounded-md border p-3 text-sm " + (connectionMessage.error ? "border-red-500/30 text-red-500" : "border-green-500/30 text-green-500")}>{connectionMessage.text}</p>}
        <p className="text-xs text-muted-foreground">{t("arkConnection.httpHint")}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="break-all font-mono">{t("arkConnection.current")}: {API_URL}</span>
          {status?.releaseTag && <span>· {status.releaseTag}</span>}
          <button type="button" className="rounded-md border px-3 py-2 text-sm" disabled={busy || connecting || restarting} onClick={refresh}>{t("arkConnection.refresh")}</button>
          {status?.localAdminOnly && !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|$)/i.test(API_URL)
            ? <span>{t("arkConnection.localAdmin")}</span>
            : <button type="button" className="rounded-md border px-3 py-2 text-sm" onClick={() => window.electron.openURL(API_URL + "/admin")}>{t("arkConnection.openAdmin")}</button>}
        </div>
        {!status && status !== null && <p className="text-xs text-muted-foreground">{t("arkConnection.offlineHint")}</p>}
      </section>
      {!session ? (
        <form className="space-y-3 rounded-xl border bg-card p-5" onSubmit={event => { event.preventDefault(); authenticate("login"); }}>
          <h2 className="text-lg font-semibold">{t("arkConnection.optionalAccount", { defaultValue: "Optional account — organization backup" })}</h2><p className="text-sm text-muted-foreground">{t("arkCatalog.connectDescription")}</p>
          <label className="block text-sm">Username<input className="mt-1 block w-full rounded-md border bg-background p-2" value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" required minLength={3} maxLength={32} /></label>
          <label className="block text-sm">Password<input className="mt-1 block w-full rounded-md border bg-background p-2" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required minLength={12} maxLength={256} /></label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="rounded-md bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50" disabled={busy || connecting || restarting || !status}>Sign in</button>
            {status?.registrationEnabled && <button type="button" className="rounded-md border px-4 py-2 disabled:opacity-50" disabled={busy || connecting || restarting || username.length < 3 || password.length < 12} onClick={() => authenticate("register")}>Create account</button>}
          </div>
          {status && !status.registrationEnabled && <p className="text-sm text-muted-foreground">Registration is disabled by the server operator.</p>}
        </form>
      ) : (
        <section className="space-y-4 rounded-xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{session.user.username}</h2>
            <button className="rounded-md border px-4 py-2" disabled={busy} onClick={() => run(async () => {
              try { await request("/ark/v1/logout", { method: "POST", token: session.token }); }
              finally { updateSession(null); setSnapshot(null); }
            })}>Sign out</button>
          </div>
          <h3 className="font-semibold">Library organization backup</h3>
          <p className="text-sm text-muted-foreground">Manually save favorites, folders and library preferences to your server. It replaces the previous snapshot and does not upload installed game files or account credentials.</p>
          <div className="flex flex-wrap gap-2">
            <button className="rounded-md bg-primary px-4 py-2 text-primary-foreground" disabled={busy} onClick={() => run(async () => {
              const result = await request("/ark/v1/snapshot", { method: "PUT", token: session.token, data: { snapshot: safeOrganization(collectStorage(["organization"])) } });
              setSnapshot(null); setMessage("Saved at " + new Date(result.updated).toLocaleString());
            })}>Save current preferences</button>
            <button className="rounded-md border px-4 py-2" disabled={busy} onClick={() => run(loadSnapshot)}>Load server snapshot</button>
            {snapshot?.snapshot && <button className="rounded-md border px-4 py-2" disabled={busy} onClick={() => {
              const applied = applyStorage(safeOrganization(snapshot.snapshot));
              setMessage(applied + " settings merged. Restart ArkV2 if changes are not visible.");
            }}>Merge snapshot</button>}
          </div>
          {snapshot?.updated && <p className="text-sm">Snapshot date: {new Date(snapshot.updated).toLocaleString()}</p>}
        </section>
      )}
      {message && <p role="status" className="rounded-md border p-3 text-sm">{message}</p>}
    </div>
  );
}
