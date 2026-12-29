import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import { Download, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { arkRequest, getCatalogToken } from "@/services/app/arkAccountService";

const waiting = (s) => s === "queued" || s === "preparing";
export default function ArkServerDownload({ game }) {
  const token = getCatalogToken();
  const [match, setMatch] = useState(null);
  const [job, setJob] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [transfer, setTransfer] = useState(null);
  const title = game.game || game.name;
  const steamAppId = game.steamAppId || game.steam_appid || game.appid;
  const igdbId = game.igdbId || game.igdb_id || game.igdb?.id;
  const resolve = useCallback(
    () =>
      arkRequest("/ark/v1/games/resolve", {
        method: "POST",
        data: { title, steamAppId, igdbId },
      }),
    [title, steamAppId, igdbId],
  );
  useEffect(() => {
    let live = true;
    resolve()
      .then((result) => {
        if (live) setMatch(result);
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setChecking(false);
      });
    return () => {
      live = false;
    };
  }, [resolve]);
  const id = match?.game?.id;
  useEffect(() => {
    if (!id) return;
    let live = true,
      timer;
    async function poll() {
      try {
        const { jobs } = await arkRequest("/ark/v1/jobs", { token });
        if (!live) return;
        const item = jobs.find(
          (x) => x.gameId === id && (x.id === job?.id || waiting(x.state)),
        );
        if (item) {
          setJob(item);
          if (item.state === "ready") {
            const result = await resolve();
            if (live) setMatch(result);
          }
          if (item.state === "failed" || item.state === "cancelled")
            setError(item.error || "Import interrompu.");
          if (waiting(item.state)) timer = setTimeout(poll, 1600);
        }
      } catch (e) {
        if (live) {
          setError(e.message);
          timer = setTimeout(poll, 5000);
        }
      }
    }
    poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id, token, resolve, job?.id]);
  const local = match?.game?.state === "available";
  async function start() {
    setBusy(true);
    setError("");
    try {
      const current = await resolve();
      setMatch(current);
      if (!current.game) {
        setError(
          current.reason === "ambiguous"
            ? "Plusieurs jeux correspondent : vérifie la liaison dans le serveur."
            : current.reason === "unsupported"
              ? "Jeu référencé, mais aucune archive compatible et vérifiable n’est disponible."
              : "Aucune source du serveur ne propose ce jeu.",
        );
        return;
      }
      if (current.game.state === "available") {
        const result = await window.electron.arkCatalog.start(
          current.game.id,
          token,
        );
        if (result) setTransfer(result);
      } else {
        const result = await arkRequest("/ark/v1/jobs", {
          method: "POST",
          data: { gameId: current.game.id },
          token,
        });
        setJob(result.job);
        if (result.job.state === "ready") setMatch(await resolve());
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!transfer?.id) return;
    let live = true;
    const timer = setInterval(async () => {
      try {
        const item = (await window.electron.arkCatalog.transfers(token)).find(
          (x) => x.id === transfer.id,
        );
        if (!live || !item) return;
        setTransfer(item);
        if (["complete", "failed", "cancelled"].includes(item.state)) {
          clearInterval(timer);
          if (item.error) setError(item.error);
        }
      } catch (e) {
        if (live) setError(e.message);
        clearInterval(timer);
      }
    }, 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [transfer?.id, token]);
  const preparing = waiting(job?.state),
    sending =
      transfer &&
      ["queued", "preparing", "downloading", "paused", "pausing", "resuming"].includes(transfer.state);
  const progress = preparing ? job : sending ? transfer : null;
  return (
    <section className="space-y-4 rounded-xl border bg-card p-5">
      <h2 className="flex items-center gap-2 font-semibold">
        <Server size={18} />
        Serveur ArkV2
      </h2>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {checking
          ? "Vérification…"
          : preparing
            ? "Import sur le serveur…"
            : local
              ? "Disponible dans le catalogue local"
              : match?.game
                ? "Source · " + (match.game.indexName || "Import configuré")
                : "Absent du catalogue local"}
      </p>
      {progress && (
        <progress
          className="w-full"
          value={progress.total ? progress.bytes : undefined}
          max={progress.total || 1}
        />
      )}
      <Button
        className="w-full gap-2"
        disabled={busy || checking || preparing || !!sending}
        onClick={start}
      >
        <Download size={16} />
        {sending
          ? "Transfert en cours…"
          : preparing
            ? "Préparation…"
            : local
              ? "Télécharger sur cet appareil"
              : "Télécharger sur le serveur"}
      </Button>
      {transfer && <Link className="block text-sm text-primary" to="/server-catalog?tab=transfers">Gérer le transfert</Link>}
      {transfer?.state === "complete" && (
        <p className="text-sm text-emerald-500">Transfert terminé.</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      {local && (
        <Link
          className="block text-sm text-primary"
          to={"/server-catalog?game=" + encodeURIComponent(id)}
        >
          Voir dans le catalogue local
        </Link>
      )}
    </section>
  );
}
