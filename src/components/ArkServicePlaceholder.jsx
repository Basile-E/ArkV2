import { Link } from "react-router-dom";
import { CloudOff, ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { servicePath } from "@/lib/arkServices";

export default function ArkServicePlaceholder({ service, className = "" }) {
  const { t } = useTranslation();
  return (
    <section
      className={`space-y-3 rounded-xl border border-border bg-card p-4 text-foreground ${className}`}
    >
      <div className="flex items-start gap-3">
        <CloudOff className="mt-1 h-5 w-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <h3 className="font-semibold">{t(`arkServices.${service}.title`)}</h3>
          <p className="text-sm text-muted-foreground">
            {t(`arkServices.${service}.description`)}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            {t("arkServices.plannedHint")}
          </p>
        </div>
      </div>
      <Link
        to={servicePath(service)}
        className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
      >
        {t("arkServices.open")} <ArrowRight className="h-4 w-4" />
      </Link>
    </section>
  );
}
