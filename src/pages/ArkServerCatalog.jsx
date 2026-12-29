import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Download, FolderOpen, Gamepad2, RefreshCw, Search, Server, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import ProtonDbCard from "@/components/download/ProtonDbCard";
import { API_URL } from "@/config/api";
import { arkRequest, getCatalogToken } from "@/services/app/arkAccountService";

function size(value) {
  if (value == null) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const index = value ? Math.min(units.length - 1, Math.max(0, Math.floor(Math.log(value) / Math.log(1024)))) : 0;
  return (value / 1024 ** index).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " " + units[index];
}
const activeStates = new Set(["queued", "preparing", "downloading"]);
export default function ArkServerCatalog() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const token = getCatalogToken();
  const [total,setTotal]=useState(0);
  const [legacySearch,setLegacySearch]=useState(false);
  const [games, setGames] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const search = params.get("q") || "";
  const selection = params.get("game");
  const visible = useMemo(() => !legacySearch ? games : games.filter(game => ([game.title,game.fileName,game.indexName,game.platform,...(game.categories||[])].join(" ")).toLocaleLowerCase().includes(search.toLocaleLowerCase().trim())), [games, search, legacySearch]);
  const selected = games.find(game => game.id === selection) || visible[0];
  const refresh = useCallback(async () => {
    if (!token) return;
    setLoading(true); setError("");
    try {
      try {const result=await arkRequest("/ark/v1/catalog/search",{method:"POST",data:{query:search,selected:selection}});setLegacySearch(false);return result;}
      catch(error){if(!/not found|404|invalid arkv2 api/i.test(error.message))throw error;setLegacySearch(true);return arkRequest("/ark/v1/catalog");}
    } finally { setLoading(false); }
  }, [token,search,selection]);
  useEffect(() => {
    setError("");
    if (!token) return;
    let active = true;
    const load = async () => {
      try {
        const catalog = await refresh();
        if (active) { setGames(catalog.games);setTotal(catalog.total??catalog.games.length); }
      } catch (e) { if (active) setError(e.message); }
    };
    const initial=setTimeout(load,search?300:0);
    const timer = setInterval(load, 12000);
    return () => { active = false; clearTimeout(initial);clearInterval(timer); };
  }, [token, refresh]);
  useEffect(() => {
    if (!token || !window.electron?.arkCatalog) return;
    let active = true;
    const poll = async () => {
      try { const items = await window.electron.arkCatalog.transfers(token); if (active) setTransfers(items); }
      catch (e) { if (active) setError(e.message); }
    };
    poll();
    const timer = setInterval(poll, 800);
    return () => { active = false; clearInterval(timer); };
  }, [token]);
  useEffect(() => {
    let active = true;
    const history = async () => {
      try {
        const result = await arkRequest("/ark/v1/jobs", { token });
        if (active) setJobs(result.jobs);
      } catch (error) {
        console.warn("ArkV2 transfer history unavailable", error.message);
      }
    };
    history();
    const timer = setInterval(history, 12000);
    return () => { active = false; clearInterval(timer); };
  }, [token]);
  async function reload() {
    try { const catalog = await refresh(); setGames(catalog.games);setTotal(catalog.total??catalog.games.length); }
    catch (e) { setError(e.message); }
  }
  async function start(game) {
    if (!token || !window.electron?.arkCatalog || busy) return;
    setBusy(true); setError("");
    try {
      const result = await window.electron.arkCatalog.start(game.id, token);
      if (result) {
        setTransfers(await window.electron.arkCatalog.transfers(token));
        await reload();
      }
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function cancel(id) {
    try { await window.electron.arkCatalog.cancel(id, token); setTransfers(await window.electron.arkCatalog.transfers(token)); await reload(); }
    catch (e) { setError(e.message); }
  }
  const status = state => t("arkCatalog.state." + state);
  const setSearch = value => { const next = new URLSearchParams(params); if (value) next.set("q", value); else next.delete("q"); next.delete("game"); setParams(next, { replace: true }); };
  const setSelected = id => { const next = new URLSearchParams(params); next.set("game", id); setParams(next, { replace: true }); };
  const transferTab = params.get("tab") === "transfers";
  useEffect(() => {
    if (transferTab && token) document.getElementById("ark-server-transfers")?.scrollIntoView();
  }, [transferTab, token]);
  const currentTransfers = new Set(transfers.map(item => item.id));
  const history = jobs.filter(item => !currentTransfers.has(item.id));
  return (
    <main className="mx-auto max-w-7xl space-y-5 p-6 text-foreground" data-arkv2-screen="server-catalog">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary"><Server className="h-6 w-6" /></div>
          <div><h1 className="text-3xl font-semibold tracking-tight">{t("arkCatalog.title")}</h1><p className="mt-1 text-sm text-muted-foreground">{t("arkCatalog.subtitle")}</p></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild><Link to="/sources">Sources</Link></Button>
          <Button variant="outline" asChild><Link to="/services?service=serverCatalog">{t("arkCatalog.connect")}</Link></Button>
          {token && <Button variant="outline" onClick={reload} disabled={loading}><RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{t("arkCatalog.refresh")}</Button>}
        </div>
      </header>
      <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
            <div className="text-sm"><span className="font-medium">{t("arkCatalog.guest")}</span><span className="ml-3 text-muted-foreground">{API_URL}</span></div>
            <div className="text-sm text-muted-foreground">{t("arkCatalog.count", { count: total })} {total>games.length?" · "+games.length+" affichés · Affine ta recherche":""}</div>
          </div>
          {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-500">{error} <Link to="/services" className="ml-2 underline">{t("arkCatalog.connect")}</Link></p>}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
              <div className="flex items-center gap-2 border-b px-4 py-3">
                <Search className="h-4 w-4 text-muted-foreground" />
                <input className="w-full bg-transparent text-sm outline-none" placeholder={t("arkCatalog.search")} aria-label={t("arkCatalog.search")} value={search} onChange={event => setSearch(event.target.value)} />
              </div>
              {visible.length ? visible.map(game => (
                <button key={game.id} onClick={() => setSelected(game.id)} className={`flex w-full items-center gap-3 border-b p-4 text-left last:border-b-0 hover:bg-muted/50 ${selected?.id === game.id ? "bg-primary/10" : ""}`}>
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border bg-background"><Gamepad2 className="h-5 w-5 text-primary" /></div>
                  <div className="min-w-0 flex-1"><div className="truncate font-medium">{game.title}</div><div className="truncate text-xs text-muted-foreground">{game.fileName}</div></div>
                  <div className="text-right text-xs"><div className={game.state === "available" ? "text-emerald-500" : "text-muted-foreground"}>{status(game.state)}</div><div className="mt-1 text-muted-foreground">{size(game.bytes)}</div></div>
                </button>
              )) : <p className="p-8 text-center text-sm text-muted-foreground">{loading ? t("arkCatalog.loading") : t("arkCatalog.empty")}</p>}
            </section>
            {selected && (
              <aside className="space-y-4">
                <section className="space-y-4 rounded-xl border bg-card p-5">
                  <div><h2 className="break-words text-xl font-semibold">{selected.title}</h2><p className="mt-1 break-all text-xs text-muted-foreground">{selected.fileName}</p></div>
                  {selected.indexName && <p className="text-sm text-muted-foreground">{[selected.indexName, selected.version, ...(selected.categories||[])].filter(Boolean).join(" · ")}</p>}
                  {selected.description && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{selected.description}</p>}
                  <dl className="grid grid-cols-2 gap-3 text-sm"><div><dt className="text-muted-foreground">{t("arkCatalog.fileSize")}</dt><dd>{size(selected.bytes)}</dd></div><div><dt className="text-muted-foreground">{t("arkCatalog.status")}</dt><dd>{status(selected.state)}</dd></div>{selected.platform && <div><dt className="text-muted-foreground">OS</dt><dd>{selected.platform}</dd></div>}{selected.steamAppId && <div><dt className="text-muted-foreground">Steam App ID</dt><dd>{selected.steamAppId}</dd></div>}</dl>
                  <Button className="w-full gap-2" onClick={() => start(selected)} disabled={busy || selected.state === "missing" || transfers.some(item => item.gameId === selected.id && activeStates.has(item.state))}><Download className="h-4 w-4" />{t("arkCatalog.download")}</Button>
                  <p className="text-xs text-muted-foreground">{t("arkCatalog.downloadHint")}</p>
                </section>
                <ProtonDbCard key={selected.id} gameName={selected.title} steamAppId={selected.steamAppId} />
              </aside>
            )}
          </div>
          <section className="rounded-xl border bg-card p-5" id="ark-server-transfers" data-arkv2-catalog-transfers>
            <h2 className="mb-1 text-lg font-semibold">{t("arkCatalog.transfers")}</h2>
            <p className="mb-4 text-xs text-muted-foreground">{t("arkCatalog.transferHint")}</p>
            {!transfers.length && !history.length && <p className="py-4 text-sm text-muted-foreground">{t("arkCatalog.noTransfers")}</p>}
            <div className="divide-y">
              {transfers.map(item => {
                const done = item.state === "preparing" ? item.preparationBytes || 0 : item.bytes;
                return <div key={item.id} className="flex flex-wrap items-center gap-3 py-4">
                  <div className="min-w-0 flex-1"><h3 className="truncate font-medium">{item.title}</h3><div className="flex gap-2 text-xs text-muted-foreground">{status(item.state)} · {size(done)} / {size(item.total)}</div>
                    {activeStates.has(item.state) && <progress className="mt-2 h-2 w-full accent-primary" value={Math.min(done, item.total || 1)} max={item.total || 1} />}
                    {item.error && <p className="text-xs text-red-500">{item.error}</p>}
                  </div>
                  {activeStates.has(item.state) && <Button variant="outline" size="sm" onClick={() => cancel(item.id)}><X className="mr-1 h-4 w-4" />{t("arkCatalog.cancel")}</Button>}
                  {item.state === "complete" && <Button variant="outline" size="sm" onClick={() => window.electron.arkCatalog.reveal(item.id, token)}><FolderOpen className="mr-1 h-4 w-4" />{t("arkCatalog.reveal")}</Button>}
                </div>;
              })}
              {history.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0"><div className="font-medium">{item.title}</div><p className="text-xs text-muted-foreground">{t("arkCatalog.serverRequest")} · {status(item.state)} · {size(item.total)}</p>{item.error && <p className="text-xs text-red-500">{item.error}</p>}</div>{games.some(g => g.id === item.gameId && g.state !== "missing") && <Button size="sm" variant="outline" disabled={busy || transfers.some(x => x.gameId === item.gameId && activeStates.has(x.state))} onClick={() => start(games.find(g => g.id === item.gameId))}>{t("arkCatalog.download")}</Button>}</div>)}
            </div>
          </section>
      </>
    </main>
  );
}
