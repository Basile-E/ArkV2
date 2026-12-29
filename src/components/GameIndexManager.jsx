import { useState, useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import { Database, RefreshCw, Search, ArrowUpRight } from "lucide-react";
import { arkRequest } from "@/services/app/arkAccountService";
import { API_URL } from "@/config/api";
import { Button } from "@/components/ui/button";

export default function GameIndexManager({ view = "index", onBack }) {
  const [revision, refresh] = useState(0);
  const [tab, setTab] = useState(view === "sources" ? "directory" : "index");
  const [total, setTotal] = useState(0);
  const [games, setGames] = useState([]);
  const [directory, setDirectory] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [query, search] = useState("");
  const [status, filter] = useState("");
  const [sort, order] = useState("");
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    arkRequest(tab === "index" ? "/ark/v1/catalog" : "/ark/v1/directory")
      .then((data) => {
        if (active) {
          if (tab === "index") {
            setGames(data.games);
            setTotal(data.total ?? data.games.length);
          } else setDirectory(data);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab, revision]);
  const grouped = useMemo(() => {
    const map = new Map();
    for (const g of games) {
      const name = g.indexName || "Bibliothèque du serveur";
      if (!map.has(name))
        map.set(name, { name, total: 0, ready: 0, remote: 0 });
      const row = map.get(name);
      row.total++;
      if (g.state === "available") row.ready++;
      if (g.state === "onDemand") row.remote++;
    }
    return [...map.values()];
  }, [games]);
  const cards = directory?.directory || [];
  const results = cards.filter(
    (s) =>
      (!status || s.statuses.includes(status)) &&
      [
        s.name,
        s.domain,
        s.description,
        ...s.categories,
        ...s.hosts,
        ...s.platforms,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  if (sort)
    results.sort((a, b) =>
      sort === "created"
        ? b.created.localeCompare(a.created)
        : (b[sort] ?? -1) - (a[sort] ?? -1),
    );
  return (
    <section className="mx-auto max-w-6xl space-y-5 p-5 text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            <Database className="text-primary" size={20} />
            Index du serveur ArkV2
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">{API_URL}</p>
        </div>
        <div className="flex gap-2">
          {onBack && (
            <Button variant="outline" onClick={onBack}>
              Retour
            </Button>
          )}
          <Button
            disabled={loading}
            variant="outline"
            onClick={() => refresh((n) => n + 1)}
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />{" "}
            Actualiser
          </Button>
        </div>
      </header>
      <div className="flex flex-wrap gap-2">
        {[
          ["index", "Mon index"],
          ["directory", "Hydra Library"],
        ].map(([key, title]) => (
          <Button
            key={key}
            variant={tab === key ? "default" : "outline"}
            onClick={() => setTab(key)}
          >
            {title}
          </Button>
        ))}
      </div>
      {error && (
        <p role="alert" className="rounded-lg border border-red-500/40 p-3">
          {error} ·{" "}
          <Link to="/services" className="underline">
            Connexion au serveur
          </Link>
        </p>
      )}
      {tab === "index" ? (
        <>
          <div className="rounded-xl border bg-card p-5">
            <div className="text-3xl font-semibold">
              {total} jeux
              {total > games.length
                ? " · résumé des " + games.length + " premiers"
                : ""}
            </div>
            <p className="my-3 text-sm text-muted-foreground">
              Le serveur regroupe les jeux locaux et les sources synchronisées.
            </p>
            <Button asChild>
              <Link to="/server-catalog">
                Ouvrir le catalogue <ArrowUpRight size={16} />
              </Link>
            </Button>
          </div>
          {grouped.map((g) => (
            <div
              key={g.name}
              className="flex flex-wrap justify-between gap-2 border-b pb-3"
            >
              <strong>{g.name}</strong>
              <span className="text-sm text-muted-foreground">
                {g.ready} disponibles · {g.remote} à importer ·{" "}
                {g.total - g.ready - g.remote} indisponibles
              </span>
            </div>
          ))}
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Pour ajouter une source, ouvre Catalogue → Sources sur ArkV2 Server.
            Les avis proviennent du répertoire et ne garantissent pas la
            sécurité des fichiers.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-w-48 flex-1 items-center gap-2 rounded-lg border px-3 py-2">
              <Search size={16} />
              <input
                aria-label="Rechercher une source"
                className="w-full bg-transparent outline-none"
                placeholder="Nom, catégorie, hébergeur…"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <select
              className="rounded-lg border bg-background p-2"
              aria-label="Statut"
              value={status}
              onChange={(e) => filter(e.target.value)}
            >
              <option value="">Tous les statuts</option>
              {[...new Set(cards.flatMap((s) => s.statuses))].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <select
              className="rounded-lg border bg-background p-2"
              aria-label="Tri"
              value={sort}
              onChange={(e) => order(e.target.value)}
            >
              {Object.entries({
                "": "Ordre du répertoire",
                rating: "Note",
                installs: "Installations",
                copies: "Copies",
                count: "Jeux",
                created: "Nouveautés",
              }).map(([v, k]) => (
                <option key={v} value={v}>
                  {k}
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs text-muted-foreground">
            {results.length} sources{" "}
            {directory &&
              " · " +
                (directory.stale ? "Dernière copie disponible · " : "") +
                new Date(directory.updated).toLocaleString()}
          </p>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {results.map((s) => (
              <article
                key={s.id}
                className="space-y-3 rounded-xl border bg-card p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <h3 className="break-words font-semibold">{s.name}</h3>
                  {s.added && (
                    <span className="text-xs text-emerald-500">Ajoutée</span>
                  )}
                </div>
                <p className="break-words text-xs text-muted-foreground">
                  {s.domain}
                </p>
                {s.description && <p className="text-sm">{s.description}</p>}
                <div className="flex flex-wrap gap-1">
                  {[
                    ...new Set([
                      ...s.statuses,
                      ...s.categories,
                      ...s.platforms,
                      ...s.hosts,
                    ]),
                  ].map((x) => (
                    <span
                      className="rounded-md bg-muted px-2 py-1 text-xs"
                      key={x}
                    >
                      {x}
                    </span>
                  ))}
                </div>
                <p className="text-sm">
                  {[
                    s.rating != null
                      ? "★ " +
                        s.rating +
                        "/5" +
                        (s.votes != null ? " (" + s.votes + ")" : "")
                      : "Non évaluée",
                    s.count != null ? s.count + " jeux" : null,
                    s.installs != null ? s.installs + " installations" : null,
                    s.copies != null ? s.copies + " copies" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
