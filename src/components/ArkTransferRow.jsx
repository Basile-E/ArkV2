import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

export const pendingArkStates = new Set(["queued","preparing","downloading","paused","pausing","resuming"]);
function size(n) {
  if(n==null)return "—";
  const i=Math.min(4,Math.max(0,Math.floor(Math.log(Math.max(1,n))/Math.log(1024))));
  return (n/1024**i).toLocaleString(undefined,{maximumFractionDigits:1})+" "+["B","KiB","MiB","GiB","TiB"][i];
}
function duration(n){return n>=3600?Math.floor(n/3600)+" h "+Math.floor(n%3600/60)+" min":n>=60?Math.floor(n/60)+" min "+n%60+" s":n+" s";}
export default function ArkTransferRow({item,token,onChange=()=>{},onDownload}) {
  const {t}=useTranslation();
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const local=typeof item.directory==="string";
  const done=local?item.state==="preparing"?item.preparationBytes??item.bytes:item.bytes:item.transferState?item.transferredBytes:item.bytes;
  const percent=item.total>0?Math.min(100,Math.floor(100*(done||0)/item.total)):null;
  const active=pendingArkStates.has(item.state);
  async function command(name){
    setBusy(true);setError("");
    try{await window.electron.arkCatalog[name](item.id,token);await onChange();}
    catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <div className="flex flex-wrap items-center gap-3 py-4">
    <div className="min-w-0 flex-1">
      <div className="flex justify-between gap-3"><h3 className="truncate font-medium">{item.title}</h3><span className="shrink-0 text-xs">{t("arkCatalog.state."+item.state)} {percent!=null&&" · "+percent+"%"}</span></div>
      <p className="text-xs text-muted-foreground">{!local&&t("arkCatalog.serverRequest")+" · "}{size(done)} / {size(item.total)}{item.speed>0&&" · "+size(item.speed)+"/s"}{item.eta!=null&&" · "+t("arkCatalog.eta")+" : "+duration(item.eta)}</p>
      {(active||item.state==="complete"||item.state==="failed")&&<progress className="mt-2 h-2 w-full accent-primary" max={100} value={percent??undefined}/>}
      {(error||item.error)&&<p role="alert" className="text-xs text-red-500">{error||item.error}</p>}
    </div>
    {local&&["queued","preparing","downloading"].includes(item.state)&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>command("pause")}>{t("arkCatalog.pause")}</Button>}
    {local&&["paused","failed","cancelled"].includes(item.state)&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>command("resume")}>{t(item.state==="paused"?"arkCatalog.resume":"arkCatalog.retry")}</Button>}
    {local&&["queued","preparing","downloading","paused"].includes(item.state)&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>command("cancel")}>{t("arkCatalog.cancel")}</Button>}
    {local&&item.state==="complete"&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>command("reveal")}>{t("arkCatalog.reveal")}</Button>}
    {!local&&["ready","failed","cancelled"].includes(item.state)&&onDownload&&<Button size="sm" variant="outline" disabled={busy} onClick={onDownload}>{t("arkCatalog.download")}</Button>}
  </div>;
}
