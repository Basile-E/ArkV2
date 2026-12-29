import { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import { Download, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { arkRequest, getCatalogToken } from "@/services/app/arkAccountService";
import { describeResolution } from "@/lib/arkDownloadDiagnostics";

const active = (state) => ["queued", "preparing", "downloading", "paused", "pausing", "resuming"].includes(state);
export default function ArkServerDownload({ game }) {
  const token = getCatalogToken();
  const [match, setMatch] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [transfer, setTransfer] = useState(null);
  const generation = useRef(0);
  const title = game.game || game.name;
  const steamAppId = game.steamAppId || game.steam_appid || game.appid;
  const igdbId = game.igdbId || game.igdb_id || game.igdb?.id;
  const resolve = useCallback(
    () => arkRequest("/ark/v1/games/resolve", { method: "POST", data: { title, steamAppId, igdbId } }),
    [title, steamAppId, igdbId],
  );
  useEffect(() => {
    const current = ++generation.current;
    setMatch(null); setTransfer(null); setError(""); setBusy(false); setChecking(true);
    resolve()
      .then(result => { if (current === generation.current) setMatch(result); })
      .catch(e => { if (current === generation.current) setError(e.message); })
      .finally(() => { if (current === generation.current) setChecking(false); });
    return () => { generation.current++; };
  }, [resolve, token]);
  const id = match?.game?.id;
  const local = match?.game?.state === "available";
  async function start(fileId) {
    const current = generation.current;
    setBusy(true); setError("");
    try {
      const result = await resolve();
      if (current !== generation.current) return;
      setMatch(result);
      if (!result.game) return;
      if(fileId&&!result.providers?.some(p=>p.files.some(f=>f.id===fileId&&["available","onDemand"].includes(f.state)))){
        setError("Cette source n’est plus disponible.");return;
      }
      // The native transfer manager imports an eligible remote archive, waits
      // for verification, then transfers it to the selected client directory.
      const item = await window.electron.arkCatalog.start(fileId||result.game.id, token);
      if (current === generation.current && item) setTransfer(item);
    } catch (e) {
      if (current === generation.current) setError(e.message);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (!transfer?.id) return;
    let live = true, timer;
    async function poll() {
      try {
        const item = (await window.electron.arkCatalog.transfers(token)).find(x => x.id === transfer.id);
        if (!live) return;
        if (item) {
          setTransfer(item);
          if (item.state === "failed") {
            setError(item.error || "Le transfert a échoué. Consulte la page Transferts.");
          } else if (item.state === "complete" || active(item.state)) {
            setError("");
          }
        }
        // Keep watching so a transfer retried from the transfer page is visible.
      } catch (e) {
        if (live) setError("Suivi du transfert : " + e.message);
      }
      if (live) timer = setTimeout(poll, 1200);
    }
    poll();
    return () => { live = false; clearTimeout(timer); };
  }, [transfer?.id, token]);
  const sending = active(transfer?.state);
  const preparing = ["queued", "preparing"].includes(transfer?.state);
  const diagnostic = error || (!checking && match && !match.game ? describeResolution(match) : "");
  return (
    <section className="space-y-4 rounded-xl border bg-card p-5">
      <h2 className="flex items-center gap-2 font-semibold"><Server size={18} />Serveur ArkV2</h2>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {checking ? "Vérification…" : preparing ? "Import et vérification sur le serveur…"
          : transfer?.state === "downloading" ? "Téléchargement sur cet appareil…"
          : transfer?.state === "paused" ? "Transfert en pause"
          : local ? "Disponible dans le catalogue local"
          : match?.game ? "Archive distante autorisée · " + (match.game.indexName || "Import configuré")
          : match?.linked ? "Association IGDB trouvée · téléchargement indisponible" : "Absent du catalogue local"}
      </p>
      {match?.providers?.length>0 && <div className="space-y-2">
        <h3 className="text-sm font-semibold">Sources associées ({match.providers.length})</h3>
        {match.providers.map(p=><details key={p.id} className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm">{p.name} · {p.files.filter(f=>f.state!=="missing").length}/{p.files.length} disponibles</summary>
          {p.files.map(f=><div key={f.id} className="mt-2 flex items-center justify-between gap-2 text-sm">
            <span className="break-all">{f.title}</span>
            {f.state==="missing"?<span className="text-muted-foreground">{describeResolution({details:[f.reason]})}</span>:
              <Button size="sm" disabled={busy||checking||sending} onClick={()=>start(f.id)}>Télécharger</Button>}
          </div>)}
        </details>)}
      </div>}
      {sending && <progress className="w-full" value={transfer.total ? transfer.bytes : undefined} max={transfer.total || 1} />}
      <Button className="w-full gap-2" disabled={busy || checking || sending} onClick={()=>start()}>
        <Download size={16} />
        {preparing ? "Préparation…" : sending ? "Transfert en cours…" : match?.game ? "Télécharger sur cet appareil" : "Revérifier la disponibilité"}
      </Button>
      {transfer && <Link className="block text-sm text-primary" to="/server-catalog?tab=transfers">Gérer le transfert</Link>}
      {transfer?.state === "complete" && <p className="text-sm text-emerald-500">Transfert terminé.</p>}
      {diagnostic && <p role="alert" className="whitespace-pre-line text-sm text-red-500">{diagnostic}</p>}
      {local && <Link className="block text-sm text-primary" to={"/server-catalog?game=" + encodeURIComponent(id)}>Voir dans le catalogue local</Link>}
    </section>
  );
}

