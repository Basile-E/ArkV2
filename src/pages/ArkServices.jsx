import { Link, useSearchParams } from "react-router-dom";
import {
  Cloud,
  Trophy,
  RefreshCw,
  Smartphone,
  Users,
  MessageSquare,
  Puzzle,
  Zap,
  Library,
  Server,
  HardDrive,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import ArkAccount from "./ArkAccount";
import { ARK_SERVICES } from "@/lib/arkServices";
import { useAppIcon } from "@/hooks/useAppIcon";

const icons = {
  library: Library,
  server: Server,
  cloud: Cloud,
  trophy: Trophy,
  refresh: RefreshCw,
  smartphone: Smartphone,
  users: Users,
  message: MessageSquare,
  puzzle: Puzzle,
  zap: Zap,
};
export default function ArkServices() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const selected = params.get("service");
  const logo = useAppIcon();
  return (
    <main
      className="mx-auto max-w-6xl space-y-6 p-6 text-foreground"
      data-arkv2-screen="services"
    >
      <header className="flex items-center gap-4">
        <img src={logo} alt="ArkV2" className="h-16 w-16 shrink-0" />
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">
            {t("arkServices.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("arkServices.subtitle")}
          </p>
        </div>
      </header>
      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="flex items-center gap-2 font-semibold">
          <HardDrive className="h-5 w-5 text-primary" /> {t("arkServices.local")}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("arkServices.localDescription")}
        </p>
      </section>
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ARK_SERVICES.map(service => {
          const Icon = icons[service.icon];
          const chosen = selected === service.id;
          return (
            <article
              key={service.id}
              id={service.id}
              data-arkv2-service={service.id}
              data-service-state={service.state}
              className={`rounded-xl border bg-card p-4 transition-colors ${chosen ? "border-primary ring-2 ring-primary/20" : "border-border"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <Icon className="h-6 w-6 text-primary" />
                <span
                  className={`rounded-full px-2 py-1 text-xs ${service.state === "available" ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-muted text-muted-foreground"}`}
                >
                  {t(`arkServices.${service.state}`)}
                </span>
              </div>
              <h2 className="mt-3 font-semibold">
                {t(`arkServices.${service.id}.title`)}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t(`arkServices.${service.id}.description`)}
              </p>
              {service.state === "planned" ? (
                <p className="mt-3 text-xs text-muted-foreground">
                  {t("arkServices.plannedHint")}
                </p>
              ) : service.id === "serverCatalog" ? (
                <Link to="/server-catalog" className="mt-3 inline-block text-sm font-medium text-primary hover:underline">{t("arkCatalog.open")}</Link>
              ) : (
                <button
                  className="mt-3 text-sm font-medium text-primary hover:underline"
                  onClick={() =>
                    document
                      .getElementById("ark-server")
                      ?.scrollIntoView({ behavior: "smooth" })
                  }
                >
                  {t("arkServices.configure")}
                </button>
              )}
            </article>
          );
        })}
      </section>
      <section id="ark-server" className="scroll-mt-24 space-y-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <Server className="h-5 w-5 text-primary" /> {t("arkServices.server")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("arkServices.serverDescription")}
        </p>
        <ArkAccount />
      </section>
    </main>
  );
}
