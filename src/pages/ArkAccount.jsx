import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { API_URL } from "@/config/api";
import { arkRequest as request } from "@/services/app/arkAccountService";
export default function ArkAccount() {
  const { t } = useTranslation();
  const [serverUrl, setServerUrl] = useState(API_URL);
  const [status, setStatus] = useState(null);
  const [restarting, setRestarting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectionMessage, setConnectionMessage] = useState(null);
  const refresh = async () => {
    try { const info = await request("/health"); setStatus(info.service === "ArkV2" ? info : false); }
    catch { setStatus(false); }
  };
  useEffect(() => { refresh(); }, []);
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
          <button type="submit" className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50" disabled={connecting || restarting || !serverUrl.trim()}>{t(connecting ? "arkConnection.testing" : "arkConnection.test")}</button>
        </form>
        {connectionMessage && <p role={connectionMessage.error ? "alert" : "status"} className={"rounded-md border p-3 text-sm " + (connectionMessage.error ? "border-red-500/30 text-red-500" : "border-green-500/30 text-green-500")}>{connectionMessage.text}</p>}
        <p className="text-xs text-muted-foreground">{t("arkConnection.httpHint")}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="break-all font-mono">{t("arkConnection.current")}: {API_URL}</span>
          {status?.releaseTag && <span>· {status.releaseTag}</span>}
          <button type="button" className="rounded-md border px-3 py-2 text-sm" disabled={connecting || restarting} onClick={refresh}>{t("arkConnection.refresh")}</button>
          {status?.localAdminOnly && !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|$)/i.test(API_URL)
            ? <span>{t("arkConnection.localAdmin")}</span>
            : <button type="button" className="rounded-md border px-3 py-2 text-sm" onClick={() => window.electron.openURL(API_URL + "/admin")}>{t("arkConnection.openAdmin")}</button>}
        </div>
        {!status && status !== null && <p className="text-xs text-muted-foreground">{t("arkConnection.offlineHint")}</p>}
      </section>
    </div>
  );
}
