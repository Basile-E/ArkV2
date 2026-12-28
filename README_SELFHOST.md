# ArkV2 — compilation et serveur auto-hébergé

Cette migration conserve le moteur de bibliothèque et les helpers Ascendara sous leurs noms internes afin de ne pas casser les chemins de données existants. L'application utilise une configuration ArkV2 indépendante. Les crédits et licences d'origine restent en place.

## Démarrage rapide sur macOS

Le mode développement et le paquet desktop léger ne nécessitent **ni Rust, ni Python, ni Docker, ni Homebrew**. Utiliser Node.js 24 LTS (par exemple via NVM ou l'installateur officiel) et Yarn Classic 1.22.22. Si Homebrew a une installation Node cassée, sélectionner NVM avec `nvm use 24` avant de lancer Yarn.

```bash
cd /Users/user/Documents/ArkV2
git pull --ff-only
nvm use 24  # seulement si Node a été installé avec NVM
yarn install --frozen-lockfile
yarn start
```

Cette commande lance Vite et la fenêtre native Electron. Dans un navigateur ordinaire, l'adresse de Vite affiche volontairement une explication : les fonctions de bibliothèque nécessitent Electron. Le compte ArkV2, le catalogue et le serveur ne sont pas requis pour ouvrir l'application. Au premier lancement, choisir éventuellement un dossier et ouvrir la bibliothèque.

Si la fenêtre ne s'affiche pas ou affiche une erreur, consulter les logs :

```bash
tail -n 100 "$HOME/Library/Application Support/ArkV2/debug.log"
cat "$HOME/Library/Application Support/ArkV2/startup.log"
```

### Application Finder (.app) sans compilation native

```bash
yarn dist-mac-app
open "$(find dist/desktop -type d -name 'ArkV2.app' -print -quit)"
```

Pour produire aussi un installateur DMG : `yarn dist-mac-app --dmg`. Le paquet ad-hoc est destiné au développement local, sans notarisation Apple. Déplacer `ArkV2.app` dans Applications pour la lancer depuis Finder sans terminal, Vite ou serveur. La configuration du serveur distant reste facultative. Ce paquet **n'inclut pas les helpers natifs** de téléchargement/installation, notifications avancées, traduction, rapports de crash, suivi des succès et Highball ; pour ces fonctions, compiler le paquet complet. Les versions de test peuvent aussi être téléchargées dans les artifacts du workflow "ArkV2 macOS desktop preview" lorsque son smoke test est réussi.

### Paquet complet

Prérequis supplémentaires : Xcode Command Line Tools, Python 3 avec venv, Rust/Cargo (Rustup recommandé), et les outils Swift pour Highball sur Apple Silicon. Voir `README_MAC_BUILD.md`.

```bash
yarn dist-mac --check
yarn dist-mac --dir
yarn dist-mac              # DMG et ZIP, architecture de la machine
yarn dist-mac-arm64        # Apple Silicon
# yarn dist-mac-intel      # Intel
```

Les résultats complets sont dans `dist/`. Le nom macOS est ArkV2, les noms techniques des helpers et le schéma historique sont conservés. Le nouveau nom de bundle peut créer un profil Electron distinct ; ne pas supprimer l'ancien profil (les chemins historiques `.ascendara` restent utilisés). Pour une distribution signée/notarisée, suivre README_MAC_BUILD.md avec **tes propres** certificats Apple ; aucun secret ou enregistrement Ascendara n'est requis. Windows : `yarn dist`. Linux : `yarn dist-linux`. Compiler sur le système cible. Le seul rendu Vite : `yarn build`.

## Démarrer le serveur

Le mode local ne nécessite aucun compte. Pour activer un compte ArkV2 facultatif :

```bash
ARKV2_ALLOW_REGISTRATION=1 docker compose up -d --build
curl http://127.0.0.1:8787/health
```

Ou sans Docker : `ARKV2_ALLOW_REGISTRATION=1 yarn server`. Le serveur utilise Node 22.13+ avec SQLite intégré (Node 24 recommandé). Dans l'application, ouvre l'onglet ArkV2 et crée un compte. Désactive ensuite les inscriptions : `ARKV2_ALLOW_REGISTRATION=0 docker compose up -d`. Les données sont persistées dans le volume `arkv2-data` (sans Docker : `server/data`). Sauvegarder la base via un arrêt propre du service ou un backup SQLite. Les sessions expirent après 24 h. Les mots de passe sont hachés avec scrypt et des sels uniques.

Le serveur écoute uniquement sur loopback par défaut. Pour un serveur distant, utilise un reverse proxy HTTPS, conserve le port interne privé, limite les accès (VPN ou pare-feu) et sauvegarde les volumes. Cette implémentation est destinée à un usage personnel ou un petit réseau de confiance ; pas de récupération de mot de passe, 2FA, ni de durcissement complet pour un service public multi-utilisateur.

## Configurer le client

Variable au lancement : `ARKV2_SERVER_URL=https://ark.example.net yarn start`. Pour une app packagée lancée depuis Finder, créer `~/.ascendara/arkv2-server.json` (macOS/Linux) ou `%APPDATA%/ascendara/arkv2-server.json` (Windows) :

```json
{"serverUrl":"https://ark.example.net"}
```

Redémarrer l'application. L'origine est partagée avec Electron, le renderer et les helpers. Une URL HTTP n'est autorisée que pour localhost/loopback. Par défaut : http://127.0.0.1:8787. Les anciennes informations d'authentification Ascendara ne sont pas utilisées.

## Services et données

| Fonction | État ArkV2 |
|---|---|
| Compte | Identité ArkV2 facultative, mots de passe, sessions révocables |
| Organisation de bibliothèque | Snapshot privé manuel des favoris/dossiers/préférences, fusion explicite |
| Bibliothèque locale | Conservée, sans compte |
| Firebase, statistiques, présence, parrainage | Désactivés |
| Catalogue, images, fichiers, métadonnées | Données fournies par l'opérateur, aucune copie du service Ascendara |
| Plugins | Registre de ce dépôt ou ARKV2_PLUGIN_REGISTRY |
| Mises à jour | Installation manuelle de tes releases GitHub ; aucune installation automatique |
| Social, messages, abonnements, sauvegarde automatique de jeux, compagnon web | Interfaces héritées désactivées ou fonctionnalités non migrées |
| Intégrations tierces indépendantes | Les services que tu configures (Steam, etc.) peuvent encore nécessiter Internet et leurs propres identifiants |

Le serveur ne fournit pas de catalogue de jeux ni de fichiers d'installation. Il ne fait aucun proxy automatique vers Ascendara. Les fichiers publics que tu possèdes ou as le droit de distribuer se placent dans `server/public` (ou volume Docker `arkv2-public`). Par exemple `json/v2/games.json` est servi sur `/json/v2/games` ; utilise le schéma attendu par le client (tableau games, metadata.lastUpdated). Les routes publiques autorisées incluent `json`, `app/json`, `app/launch`, `api/proxy`, `api/metadata`, `retro/metadata`, `language`, `v3/verifiedgames`, `v2/image`, `covers`, `files`, `plugins`. Pour les requêtes à paramètres, le nom de fichier est le SHA-256 de JSON.stringify des paires triées par clé, sous le chemin de la route. Les endpoints absents répondent 404. Pour une intégration complète, implémenter les fournisseurs adaptés à tes propres données. N'héberge pas de secrets dans le volume public.

Le snapshot de compte n'est pas une sauvegarde de fichiers de jeu. Pour migrer la bibliothèque complète, utiliser les fonctions d'export/import local déjà présentes.

## Tests

```bash
yarn test:selfhost
yarn test
yarn build
yarn test-downloader
```

Tester ensuite le vrai paquet sur chaque OS, les imports locaux, le lancement, la connexion au serveur, la synchronisation manuelle et les fonctions que tu actives. Les identifiants internes, chemins et icônes de l'ancien projet restent à renommer séparément après migration des données.

## Services ArkV2

La page **Services** (`#/services`) remplace l'ancien espace compte. Les anciennes URLs et l'ordre de navigation sont migrés. Les services non implémentés sont explicitement indiqués comme tels, sans paiement ni faux statut d'abonné : sauvegardes cloud PC/rétro, succès, synchronisation de la bibliothèque, compagnon/téléchargements à distance, social, avis, mods et trainers. Le compte ArkV2 et le snapshot d'organisation existants restent facultatifs, connectés uniquement au serveur configuré.

Les fonctions locales (file de téléchargement et reprise, liste Steam, mises à jour du catalogue configuré, sauvegardes Ludusavi, avatar local et préréglages rétro) n'ont pas besoin de compte ArkV2. La liste Steam nécessite toujours une connexion Steam et les fournisseurs tiers conservent leurs propres conditions et identifiants. Les fonctions qui dépendent d'outils natifs ne sont pas toutes disponibles dans le paquet macOS léger. Les alertes de liste Steam restent facultatives, activables dans les réglages de la liste.
