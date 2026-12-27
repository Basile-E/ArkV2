# ArkV2 — compilation et serveur auto-hébergé

Cette migration conserve le moteur de bibliothèque et les helpers Ascendara sous leurs noms internes afin de ne pas casser les chemins de données existants. L'application utilise une configuration ArkV2 indépendante. Les crédits et licences d'origine restent en place.

## Développement sur macOS

Prérequis : Xcode Command Line Tools, Node.js 22.14+ (Node 24 recommandé), Yarn Classic 1.22.22, Python 3 avec venv, Rust/Cargo. Pour Apple Silicon, le build Highball utilise Swift et les outils Xcode.

```bash
xcode-select --install
brew install node@24 python rust
npm install --global yarn@1.22.22
cd /Users/user/Documents/ArkV2
yarn install --frozen-lockfile
yarn test:selfhost
yarn start
```

Le mode développement lance Vite et Electron. Pour les fonctions qui nécessitent les helpers natifs, compile d'abord les helpers avec les scripts de distribution.

```bash
yarn dist-mac --check
yarn dist-mac --dir
yarn dist-mac              # DMG et ZIP, architecture de la machine
yarn dist-mac-arm64        # Apple Silicon
# yarn dist-mac-intel      # Intel
```

Les résultats sont dans `dist/`. Les noms historiques Ascendara sont conservés dans le packaging. Pour une distribution signée/notarisée, suivre README_MAC_BUILD.md avec **tes propres** certificats Apple ; aucun secret ou enregistrement Ascendara n'est requis. Windows : `yarn dist`. Linux : `yarn dist-linux`. Compiler sur le système cible. Le seul rendu Vite : `yarn build`.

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
