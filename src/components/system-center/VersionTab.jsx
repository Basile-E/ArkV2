import { forwardRef } from "react";
import { ExternalLink, Github, Package, HardDrive, Server, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FeatureSection } from "@/components/feature-centers/FeatureCenterPrimitives";
import { useAppIcon } from "@/hooks/useAppIcon";
import { useLanguage } from "@/context/LanguageContext";

const releaseUrl = "https://github.com/Basile-E/ArkV2/releases";
const VersionTab = forwardRef(function VersionTab({ t, hideBadge }, badgeRef) {
  const logo = useAppIcon();
  const { language } = useLanguage();
  const fr = language === "fr" || language?.startsWith("fr-");
  const items = fr ? [
    [HardDrive, "Plusieurs dossiers de jeux", "Détection automatique des archives et installations identifiables."],
    [Server, "Catalogue sans compte", "Accès et transferts depuis le serveur ArkV2 sans inscription."],
    [ShieldCheck, "Distribution locale", "Les builds sont compilés sur les machines locales et distribués via GitHub Releases."],
  ] : [
    [HardDrive, "Multiple game folders", "Automatic discovery of archives and identifiable installations."],
    [Server, "Guest catalog", "Browse and transfer from ArkV2 Server without registration."],
    [ShieldCheck, "Local distribution", "Build locally and distribute through GitHub Releases."],
  ];
  return <div className="space-y-5">
    <section className="flex flex-wrap items-center gap-5 rounded-2xl bg-gradient-to-br from-primary/15 via-primary/5 to-transparent p-6 shadow">
      <img ref={badgeRef} src={logo || "icon.png?brand=ark-v1"} alt="ArkV2" className="h-20 w-20" style={{opacity:hideBadge?0:1}} />
      <div className="min-w-0 flex-1"><h2 className="text-3xl font-bold">ArkV2 {__ARK_VERSION__}</h2><p className="mt-1 text-sm text-muted-foreground">{t("featureCenters.system.about.tagline")}</p>
      <p className="mt-2 font-mono text-xs text-muted-foreground">{__APP_REVISION__.slice(0,8)}</p></div>
      <Button variant="outline" onClick={()=>window.electron.openURL(releaseUrl)}><Package className="mr-2 h-4 w-4"/>{fr?"Releases ArkV2":"ArkV2 releases"}<ExternalLink className="ml-2 h-4 w-4"/></Button>
    </section>
    <FeatureSection title={t("featureCenters.system.version.latestChanges")}>
      <div className="grid gap-3 lg:grid-cols-2">{items.map(([Icon,title,description])=><div key={title} className="rounded-xl border p-4"><Icon className="mb-2 h-5 w-5 text-primary"/><h3 className="font-semibold">{title}</h3><p className="mt-1 text-sm text-muted-foreground">{description}</p></div>)}</div>
    </FeatureSection>
    <Button variant="outline" onClick={()=>window.electron.openURL("https://github.com/Basile-E/ArkV2")}><Github className="mr-2 h-4 w-4"/>GitHub — ArkV2</Button>
  </div>;
});
export default VersionTab;
