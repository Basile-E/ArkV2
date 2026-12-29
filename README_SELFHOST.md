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
TAG="$(node scripts/arkv2-version.cjs)"
open "$(find "dist/desktop/$TAG" -type d -name "ArkV2-$TAG.app" -print -quit)"
```

Pour produire aussi un installateur DMG : `yarn dist-mac-app --dmg`. Le paquet ad-hoc est destiné au développement local, sans notarisation Apple. Déplacer `ArkV2-v0.1.2-<commit>.app` dans Applications pour la lancer depuis Finder sans terminal, Vite ou serveur. La configuration du serveur distant reste facultative. Ce paquet **n'inclut pas les helpers natifs historiques** de téléchargement/installation, notifications avancées, traduction, rapports de crash, suivi des succès et Highball ; pour ces fonctions, compiler le paquet complet. Les versions distribuées sont disponibles dans [Releases ArkV2](https://github.com/Basile-E/ArkV2/releases), dès leur publication depuis chaque machine native. Le client macOS reste construit localement.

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

Ou sans Docker : `ARKV2_ALLOW_REGISTRATION=1 yarn server`. Le serveur utilise Node 22.13+ avec SQLite intégré (Node 24 recommandé). Dans l'application, ouvre l'onglet Services et crée un compte. Désactive ensuite les inscriptions : `ARKV2_ALLOW_REGISTRATION=0 docker compose up -d`. Les données sont persistées dans le volume `arkv2-data` (sans Docker : `server/data`). Sauvegarder la base via un arrêt propre du service ou un backup SQLite. Les sessions expirent après 24 h. Les mots de passe sont hachés avec scrypt et des sels uniques.

Le serveur écoute uniquement sur loopback par défaut. Dans l’application serveur Windows, active le mode réseau local pour une connexion HTTP depuis un réseau privé de confiance. Pour un accès distant sur Internet, utilise plutôt un reverse proxy HTTPS, conserve le port interne privé, limite les accès (VPN ou pare-feu) et sauvegarde les volumes. Cette implémentation est destinée à un usage personnel ou un petit réseau de confiance ; pas de récupération de mot de passe, 2FA, ni de durcissement complet pour un service public multi-utilisateur.

## Configurer le client

Variable au lancement : `ARKV2_SERVER_URL=https://ark.example.net yarn start`. Pour une app packagée lancée depuis Finder, créer `~/.ascendara/arkv2-server.json` (macOS/Linux) ou `%APPDATA%/ascendara/arkv2-server.json` (Windows) :

```json
{"serverUrl":"https://ark.example.net"}
```

Redémarrer l'application. L'origine est partagée avec Electron, le renderer et les helpers. HTTP est autorisé pour localhost/loopback et les adresses IPv4 privées (10.x.x.x, 172.16–31.x.x et 192.168.x.x) ; HTTPS reste disponible pour un serveur distant. Dans Services, tu peux saisir une simple IP : le port 8787 est alors utilisé. **Tester et connecter** vérifie /health sans envoyer de mot de passe, enregistre l’adresse et redémarre automatiquement le client. Par défaut : http://127.0.0.1:8787. Les anciennes informations d'authentification Ascendara ne sont pas utilisées.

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

Le serveur fournit désormais un catalogue privé de tes propres fichiers (voir ci-dessous). Il ne fait aucun proxy automatique vers Ascendara. Les fichiers publics que tu possèdes ou as le droit de distribuer se placent dans `server/public` (ou volume Docker `arkv2-public`). Par exemple `json/v2/games.json` est servi sur `/json/v2/games` ; utilise le schéma attendu par le client (tableau games, metadata.lastUpdated). Les routes publiques autorisées incluent `json`, `app/json`, `app/launch`, `api/proxy`, `api/metadata`, `retro/metadata`, `language`, `v3/verifiedgames`, `v2/image`, `covers`, `files`, `plugins`. Pour les requêtes à paramètres, le nom de fichier est le SHA-256 de JSON.stringify des paires triées par clé, sous le chemin de la route. Les endpoints absents répondent 404. Pour une intégration complète, implémenter les fournisseurs adaptés à tes propres données. N'héberge pas de secrets dans le volume public.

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

La page **Services** (`#/services`) remplace l'ancien espace compte. Les anciennes URLs et l'ordre de navigation sont migrés. Le catalogue serveur et le transfert ArkV2 sont disponibles sans helper natif. Les services non implémentés sont explicitement indiqués comme tels, sans paiement ni faux statut d'abonné : sauvegardes cloud PC/rétro, succès, synchronisation de la bibliothèque, compagnon/téléchargements à distance, social, avis, mods et trainers. Le compte ArkV2 et le snapshot d'organisation existants restent facultatifs, connectés uniquement au serveur configuré.

Les fonctions locales (file de téléchargement et reprise, liste Steam, mises à jour du catalogue configuré, sauvegardes Ludusavi, avatar local et préréglages rétro) n'ont pas besoin de compte ArkV2. La liste Steam nécessite toujours une connexion Steam et les fournisseurs tiers conservent leurs propres conditions et identifiants. Les fonctions qui dépendent d'outils natifs ne sont pas toutes disponibles dans le paquet macOS léger. Les alertes de liste Steam restent facultatives, activables dans les réglages de la liste.

## ArkV2 Server : catalogue privé et gestion des téléchargements

Le serveur possède désormais une interface d’administration web à `/admin`, un catalogue privé et une file de préparation persistante. Le **client ArkV2** peut parcourir ce catalogue, demander la préparation d’un jeu et recevoir le fichier dans un dossier choisi. Le nouveau moteur utilise les flux Node/Electron, pas AscendaraDownloader ; il fonctionne également dans le paquet macOS léger. Les autres anciens fournisseurs restent séparés pendant la migration.

### Installation sur ton serveur (Docker recommandé)

Sur la machine qui héberge tes fichiers, clone ce dépôt et sélectionne la branche `main`. Depuis le dossier du dépôt :

```bash
mkdir -p server/games
export ARKV2_ADMIN_TOKEN="$(openssl rand -hex 32)"
printf 'Clé administration (à conserver en privé) : %s\n' "$ARKV2_ADMIN_TOKEN"
ARKV2_ALLOW_REGISTRATION=1 docker compose up -d --build
```

- Interface d’administration : `http://127.0.0.1:8787/admin` sur le serveur, avec la clé ci-dessus (distincte du compte client).
- Catalogue : dépose les archives de jeux que tu es autorisé à distribuer dans `server/games`. Tu peux définir `ARKV2_GAMES_DIR=/chemin/vers/tes/jeux` avant `docker compose up` pour monter un autre dossier. Le processus Docker (utilisateur Node, UID 1000 sur Linux) doit pouvoir lire les archives et écrire dans le dossier si tu actives les imports. N’ajoute pas ce dossier à une route publique ou à Git.
- Conserve la clé admin dans un fichier `.env` local protégé ou un gestionnaire de secrets pour les prochains redémarrages. Sans clé, l’API d’administration reste désactivée.
- Pour une installation sans Docker, utilise Node 24 et `ARKV2_ALLOW_REGISTRATION=1 ARKV2_ADMIN_TOKEN="$ARKV2_ADMIN_TOKEN" node server/server.cjs`. Défaut : `server/games`, données SQLite dans `server/data`. `ARKV2_DATA_DIR`, `ARKV2_PUBLIC_DIR` et `ARKV2_GAMES_DIR` sont configurables.

Monte l’interface et l’API derrière ton reverse proxy HTTPS sur le réseau de confiance ; le port Compose n’est volontairement publié que sur loopback. Une alternative privée pour le tester depuis le Mac est un tunnel SSH : `ssh -L 8787:127.0.0.1:8787 utilisateur@ton-serveur` (garde la session ouverte), puis le client peut utiliser `http://127.0.0.1:8787`. Pour l’EXE Windows, le mode LAN HTTP direct est décrit ci-dessous ; utilise-le seulement sur ton réseau privé de confiance et ne publie pas le port sur Internet.

### Catalogue

Par défaut, chaque fichier non vide (ZIP, 7z, RAR, tar.gz, TGZ, ISO, DMG, EXE, MSI, PKG, AppImage) situé directement dans le dossier devient une entrée. Les sous-dossiers, liens symboliques, fichiers partiels et types non pris en charge sont ignorés. Pour les jeux à plusieurs fichiers, prépare une archive unique. Aucun code ni installateur ne s’exécute automatiquement.

Pour renseigner le titre, la plateforme, la description et le Steam App ID (ProtonDB), place un `catalog.json` dans le même dossier que les archives. Tu peux reprendre `server/catalog.example.json` et l’adapter :

```json
{
  "games": [
    {
      "id": "mon-jeu",
      "title": "Mon jeu",
      "file": "Mon jeu.zip",
      "platform": "Windows",
      "description": "Archive personnelle",
      "steamAppId": null
    }
  ]
}
```

Renseigne l’App ID Steam réel si tu le connais. Le fichier doit être directement dans le dossier de jeux ; les noms et identifiants doivent être uniques. Les archives sans entrée de manifeste apparaissent aussi. Le tableau d’administration s’actualise toutes les trois secondes.

### Préparation à la demande (facultative)

Un jeu du manifeste peut avoir un champ `source` pour un fichier autorisé que tu contrôles, non encore présent sur le serveur. Fournis une URL HTTPS directe, sa taille exacte en octets et son SHA-256 attendu. Exemple de structure (les valeurs sont à remplacer par celles de ton propre fichier) :

```json
"source": {
  "url": "https://packages.example.net/mon-jeu.zip",
  "bytes": 123456,
  "sha256": "<SHA-256 hexadécimal réel, 64 caractères>"
}
```

Configure `ARKV2_IMPORT_ORIGINS=https://packages.example.net` (plusieurs origines séparées par une virgule) et redémarre le serveur. Ce mode est désactivé si aucune origine n’est autorisée. Les clients demandent uniquement un identifiant présent au catalogue ; ils ne peuvent pas choisir une URL de téléchargement. Les redirections sont refusées. Le serveur prépare une archive à la fois, vérifie taille et SHA-256, publie le fichier seulement s’il est valide et reprend les demandes interrompues à son redémarrage. Le dashboard indique aussi l’envoi au client. Les fichiers sources sont uniquement ceux pour lesquels tu disposes des droits nécessaires.

### Côté client

1. Dans **Services**, saisis l’adresse IP locale de ton serveur Windows (ou son origine HTTPS), puis clique **Tester et connecter**. ArkV2 vérifie le serveur et redémarre automatiquement si l’adresse change.
2. Aucun compte n’est nécessaire pour ouvrir le catalogue ou demander un transfert. Les comptes restent facultatifs pour la sauvegarde des préférences.
3. Ouvre **Catalogue serveur** depuis la navigation ou Services. Sélectionne un jeu et clique **Télécharger depuis le serveur** ; choisis le dossier de destination.
4. Suis la préparation puis le transfert dans **Transferts serveur**. Le téléchargement continue pendant la navigation. Une fois terminé, ouvre son dossier et installe ou importe manuellement le jeu dans la bibliothèque.

Avec le client et le serveur 0.1.5, les dossiers sont transférés fichier par fichier par blocs de 4 Mio vérifiés par SHA-256. Après interruption, relancez le téléchargement vers le même emplacement pour reprendre si la source est inchangée. Conservez le dossier temporaire caché `.ark-part-*`. Les archives existantes restent des téléchargements simples sans reprise.

### ProtonDB

L’encart **Linux et Steam Deck** est affiché sur les fiches de téléchargement, de bibliothèque et du catalogue serveur, sur tous les OS. Il récupère le niveau ProtonDB, la certification Steam Deck et le support manette directement auprès de ProtonDB et Steam, sans l’API Ascendara. Sans App ID connu, il tente une correspondance exacte du titre via Steam ; en cas d’ambiguïté ou de données indisponibles, renseigne manuellement l’App ID. Cela nécessite Internet ; les résultats concernent la version Steam et ne garantissent pas le fonctionnement du fichier hébergé.

Tests : `yarn test:selfhost` (comptes, catalogue, autorisation, file, intégrité, transfert natif) et `yarn test:startup` (inclut les tests ProtonDB et le moteur serveur).

## Versions ArkV2 et application serveur Windows

Les distributions ArkV2 ont désormais un tag de version indépendant : `v0.1.2-<commit Git sur 8 caractères>`. Le numéro ArkV2 se trouve dans `server/version.json` ; le numéro hérité de l’application reste inchangé pour la compatibilité interne. Un build local non commité ajoute `-dirty`. Le bundle Finder et son ZIP portent ce tag, et le fichier exécutable serveur Windows également. Le nom interne de l’exécutable macOS et l’identifiant du bundle restent stables pour éviter de perturber le profil de bibliothèque. Les anciens scripts de compilation complète des helpers ne sont pas renommés par cette migration.

### Publication dans GitHub Releases

GitHub Actions publie uniquement le serveur Windows x64 et son SHA-256 en préversion sur main lors des changements du serveur ou de son packaging. Le workflow server-release.yml peut aussi être lancé manuellement sur main. Aucun client macOS n’est construit par ce workflow. Le packager léger réutilise Electron officiel précompilé (version verrouillée dans yarn.lock, ZIP vérifié par SHA-256). Il compile seulement l'interface et assemble les ressources dans des ZIP. Python 3, Node 24, Yarn Classic et GitHub CLI authentifié sont nécessaires sur la machine de publication.

```bash
yarn install --frozen-lockfile
yarn release:local
```

Sur Linux, les deux cibles Windows x64 (serveur) et macOS ARM64 (client) peuvent être assemblées sans Electron Builder ni Wine. Pour macOS, il faut un outil de signature ad-hoc : codesign sur Mac ou rcodesign sur Linux, fourni via ARKV2_MAC_SIGNER. Le paquet n'est pas notarisé. Sur chaque plateforme native, la cible correspondante est utilisée par défaut. `--target=win32-x64`, `--target=darwin-arm64` ou `--target=darwin-x64` permet de choisir une cible. `--build-only` assemble sans publier ; `--upload-only` vérifie puis publie les archives existantes. Les archives sont sous dist/portable/<tag>/ avec leurs empreintes SHA-256. La commande locale ne déclenche aucun workflow. Les fonctions qui nécessitent les anciens helpers natifs demeurent indisponibles dans le client léger. Une vérification de démarrage sur chaque plateforme est nécessaire.

### Serveur Windows portable (recommandé sur un PC Windows x64)

Dans [Releases ArkV2](https://github.com/Basile-E/ArkV2/releases), télécharge `ArkV2-Server-<tag>-Windows-x64.zip`, extrais tout le dossier et ouvre `ArkV2 Server.exe`. C’est une application portable indépendante qui embarque Electron, Node, SQLite et le serveur. Aucun Docker, Rust, Python ni Node à installer sur le PC serveur. Le build de développement n’est pas signé avec un certificat Windows : SmartScreen peut afficher un avertissement.

Au premier lancement :
- Le serveur ouvre sa propre fenêtre d’administration et génère une clé d’administration privée. La connexion à cette fenêtre locale est automatique.
- Utilise **Ajouter un jeu** pour choisir un fichier ZIP/7z/etc. sur le PC, saisir le titre, la plateforme, la description et le Steam App ID. Le fichier est envoyé progressivement au dossier des jeux et enregistré dans le catalogue. Le bouton **Modifier** permet de modifier les métadonnées et d'associer un autre fichier sans toucher à un JSON à la main.
- Dans **Configuration du serveur**, change le dossier de stockage au besoin (un disque NTFS est recommandé), autorise temporairement la création de comptes, configure éventuellement les origines HTTPS d’import. Un changement de dossier ou d’origines redémarre le processus et n’efface pas les anciens fichiers.
- Les données sont conservées dans `%APPDATA%\ArkV2 Server`, indépendamment du nom ou de la version de l'EXE. Le dossier par défaut des jeux est `%APPDATA%\ArkV2 Server\games`. Sauvegarde ce dossier de profil et tes archives. Pour mettre à jour, arrête l’ancienne version puis lance le nouvel EXE ; n’exécute pas deux serveurs sur le même port.
- Fermer la fenêtre masque le serveur dans la zone de notification ; utilise **Arrêter le serveur** dans le menu de l’icône pour quitter réellement. Si la zone de notification n’est pas disponible, la fermeture quitte l’application.

### Connexion directe Mac ↔ Windows sur le réseau local

1. Sur le PC Windows, lance ArkV2 Server et clique **Activer le réseau local** dans **Connexion des clients** ; confirme le redémarrage. Cette option est mémorisée et peut être désactivée à tout moment.
2. L’interface affiche les adresses IPv4 privées du PC (Wi-Fi, Ethernet, etc.) avec leur port, par exemple `http://192.168.1.50:8787`. Si Windows demande l’accès réseau, autorise uniquement les **réseaux privés**. Si nécessaire, autorise le port TCP 8787 sur le profil privé du pare-feu Windows ; ne désactive pas le pare-feu.
3. Sur le Mac, ouvre **Services**, colle l’adresse (ou saisis simplement `192.168.1.50`), puis clique **Tester et connecter**. Le client teste le serveur sans identifiants, enregistre l’adresse et redémarre si nécessaire. Sur macOS, accepte l’autorisation d’accès au réseau local si demandée ; sinon vérifie Réglages Système → Confidentialité et sécurité → Réseau local, puis relance le test.
4. Ouvre directement le Catalogue serveur. Aucun compte n’est nécessaire ; les transferts utilisent une identité de visiteur distincte par installation.

Le mode LAN de l’EXE écoute sur IPv4, refuse les clients hors plages privées et les requêtes utilisant un nom d’hôte inattendu. L’administration reste accessible uniquement depuis le PC serveur via sa fenêtre native ou `http://127.0.0.1:8787/admin`. Le serveur ne change pas automatiquement les règles du pare-feu ni du routeur. Les mots de passe et les transferts HTTP ne sont pas chiffrés : utilise un réseau privé de confiance, des identifiants dédiés, et **ne redirige pas le port 8787 sur Internet**. Si l’IP change (DHCP), copie la nouvelle adresse et reconnecte le client. Pour HTTPS avec un reverse proxy, désactive le mode LAN et configure le proxy vers le service loopback ; un tunnel SSH reste possible.

Compilation sur Windows (pour le développement, pas nécessaire pour installer l’EXE) :

```powershell
yarn install --frozen-lockfile
yarn test:server-admin
yarn dist-server-win
```

Résultat : `dist/server-desktop/<tag>/ArkV2-Server-<tag>-Windows-x64.exe`.

### Éditeur de catalogue depuis l’interface web (Windows ou Docker/Node)

L’interface `/admin` permet aussi d’ajouter ou de modifier tous les jeux existants. Un upload binaire nécessite un fichier non vide et un nom unique ; l’archive est écrite en streaming dans un fichier temporaire, puis publiée sans écraser un fichier existant. Si tu veux remplacer le package d’un jeu, envoie une archive portant un nouveau nom et associe-la au jeu : l’ancienne archive reste sur le disque. Les modifications de titre, description, plateforme, App ID et source sont atomiques. Pour modifier un jeu préparé à la demande, l’origine doit avoir été autorisée auparavant ; les URL sources ne sont jamais renvoyées dans le catalogue client. Les modifications concurrentes ou les changements de package pendant une préparation ou un transfert actif sont refusés.

Pour un reverse proxy HTTPS, adapte sa limite de taille et ses délais d’upload aux archives volumineuses. Le serveur gère un upload à la fois, jusqu’à 1 Tio avec espace disque disponible. Les envois interrompus repartent du début ; les fichiers partiels sont nettoyés. L’application n’exécute aucun fichier téléchargé automatiquement.


## Nouveautés 0.1.2

- Le dossier principal conserve ses archives, son manifeste et les uploads existants. Sur Windows, ajoute ou retire d'autres dossiers dans Configuration du serveur. Aucun fichier n'est déplacé ou supprimé. Pour Node/Docker, configure `ARKV2_ADDITIONAL_GAMES_DIRS` avec un tableau JSON de chemins absolus ; monte chaque dossier correspondant dans le conteneur.
- Détection renouvelée automatiquement : archives et installations Windows identifiables, en ignorant les liens symboliques, les redistribuables et les exécutables ambigus. Inspirée du principe de parcours et classement de Hydra, sans appeler son API. Les installations sont transférées directement sans archive intermédiaire. Les entrées détectées supplémentaires sont en lecture seule ; les métadonnées des archives du dossier principal restent modifiables.
- Le catalogue peut être consulté sans identifiant. Un jeton aléatoire local isole les transferts de chaque visiteur. Les comptes ne sont nécessaires que pour les services personnels de sauvegarde. L’administration reste protégée et locale en mode LAN.
- IMPORTANT : ne rends pas le serveur accessible à tout Internet. Le catalogue et ses fichiers sont disponibles sans compte à tous les clients pouvant joindre le service ; utilise un LAN de confiance, VPN ou contrôle d’accès au reverse proxy.


### BitTorrent autorisé (0.2.13)

Le pont optionnel utilise une instance **dédiée** de qBittorrent 5.x sur le même PC. Activer son interface Web uniquement sur `127.0.0.1`, avec authentification, protection CSRF et validation de l'hôte. Configurer les variables d'environnement avant de démarrer ArkV2 Server : `ARKV2_QBIT_PORT`, `ARKV2_QBIT_USERNAME`, `ARKV2_QBIT_PASSWORD`. qBittorrent n'est pas fourni dans le ZIP.

Dans Transferts, saisir un magnet BitTorrent v1 ou un fichier torrent (512 Kio maximum), un titre, le nom de l'archive finale, la taille exacte et le SHA-256 obtenu auprès d'un distributeur de confiance. Confirmer les droits de téléchargement **et de redistribution**. Depuis le tableau de bord, un seul envoi du formulaire lance le téléchargement et la publication après vérification automatique de la taille et du SHA-256. Pause et reprise restent disponibles. Les tâches antérieures restent manuelles. Une seule archive à la racine du torrent est acceptée. Aucun téléchargement de source indexée n'est automatiquement converti en torrent. Les fichiers restent dans `.ark-torrents` sous le stockage serveur et ne sont pas exposés au client avant vérification et copie exclusive ; le catalogue et le transfert client natif existants prennent ensuite le relais.

Configurer un quota de disque et des limites de débit dans l'instance dédiée : les pairs et métadonnées magnet sont externes, et la taille réelle peut être inconnue avant démarrage. La vérification finale SHA-256 et taille est obligatoire. La gestion des torrents rejetés et du nettoyage du dossier de staging se fait par l'administrateur dans qBittorrent, sans effacement automatique. Ne pas utiliser une instance partagée avec d'autres applications.

Les fichiers HTTPS de format inconnu dont la source autorisée fournit la taille exacte et le SHA-256 sont transférés sous extension .arkdata, sans installation. Utiliser un client à jour.

Dans Search, les sources sont récupérées dynamiquement du serveur ; la sélection multiple conserve uniquement les fiches reconnues par le Linker et associées à au moins une source sélectionnée active. Le filtre ne change ni l'autorisation d'import, ni le catalogue de fichiers disponibles.
