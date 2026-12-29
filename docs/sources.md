# ArkV2 0.2.2 — Index du serveur et Hydra Library

Depuis le serveur Windows, ouvrir Sources. Hydra Library charge le répertoire public automatiquement. Les compteurs, notes et statuts proviennent du répertoire. Ils ne constituent pas une vérification des fichiers. Le bouton + Ajouter autorise la synchronisation de cet index uniquement, sans autoriser les hébergeurs de jeux. Les index publics doivent être accessibles directement en HTTPS sur IPv4 publique. Pour une source privée, utiliser les origines configurées et l’import manuel.

Accueil et Recherche utilisent les fiches du fichier ascendara_games.json du dossier configuré ou du dossier localindex par défaut. Sans fichier local, le client tente de synchroniser le flux /json/v2/games du serveur. Il faut fournir cet index indépendamment des abonnements.

Dans Sources, le total compte les titres distincts des abonnements actifs après normalisation. Un même jeu peut apparaître dans plusieurs sources. Les compteurs incluent les références sans archive compatible. La gestion se fait sur le serveur.

Depuis la fiche, choisir « Télécharger sur le serveur ». ArkV2 cherche par identifiant Steam ou par titre. Après vérification de l’archive, choisir « Télécharger sur cet appareil ». Si le fichier est déjà présent, cette deuxième action est disponible directement. Le catalogue du serveur recense les fichiers et dossiers disponibles.

Le répertoire reste en mémoire pendant 30 minutes. Les index ajoutés sont stockés dans SQLite et restent disponibles hors ligne. Limites : 64 Mio par index, 120 000 entrées par source, 150 000 cumulées, 32 abonnements. Les index sans taille exacte, SHA-256 ou archive HTTPS autorisée restent consultables uniquement. Les liens magnet et les pages intermédiaires ne sont pas téléchargés.

## Import manuel

Dans Configuration du serveur, autoriser une origine HTTPS par ligne pour le répertoire, les index et les fichiers. Utiliser uniquement des domaines de confiance et des contenus autorisés. Toute personne pouvant joindre le serveur peut demander les imports du catalogue public. Les fichiers restent stockés sur le serveur.

Dans Sources, coller l’URL d’un répertoire, cliquer sur Parcourir puis sur + Ajouter. Pour un index seul, utiliser Ajouter cet index. Un répertoire est un fichier JSON hébergé par l’opérateur. 

```json
{"sources":[{"name":"Démo","url":"https://games.example/index.json","categories":["Puzzle"],"platforms":["Windows"],"count":1,"rating":{"average":4.2,"total":12},"status":["Trusted"]}]}
```

Les avis et badges sont déclaratifs. Remplacer les exemples par ses propres données. Un index Hydra utilise downloads et uris. Pour Ascendara, utiliser un tableau ou games avec game, category et download_links. ArkV2 accepte aussi games avec title, file et source contenant url, bytes et sha256.

```json
{"name":"Démo","downloads":[{"title":"Puzzle","platform":"Windows","categories":["Puzzle"],"uris":["https://games.example/puzzle.zip"],"bytes":12345,"sha256":"REMPLACER_PAR_64_CARACTERES_HEXADECIMAUX"}]}
```

Seul le premier lien direct compatible est utilisé. Sans taille exacte en octets, empreinte SHA-256 et nom de paquet compatible, la fiche reste consultable. Les sources ne déclenchent ni extraction ni exécution. Le serveur vérifie les octets et le SHA-256 avant publication. Le nom stocké dérive de l’empreinte.

Les index sont conservés dans SQLite et actualisés après six heures, avec vérification toutes les 30 minutes. Une erreur conserve le dernier index valide. Retirer une source conserve les archives déjà téléchargées. La fusion des index utilise titre, plateforme et version. Les liens ne sont pas publiés dans le catalogue client.

## 0.2.4 — Liaison des références à la base de jeux

Dans Sources, importe un export JSON IGDB autorisé (tableau ou objet `games`).
Chaque fiche possède un identifiant IGDB (`id` ou `igdbId`), un `name` ou `title`,
et facultativement `steamAppId`, `steamIds`, `aliases` ou les champs IGDB
`external_games` et `alternative_names` développés. ArkV2 ne fournit pas de clés IGDB.

Une référence d'un abonnement ne possède qu'un seul lien en SQLite. Un jeu peut
regrouper plusieurs références. La liaison automatique donne priorité à l'ID
IGDB, puis à l'ID Steam, puis au titre/alias normalisé unique; les contradictions
restent non liées. Dans Tester la recherche, un administrateur peut assigner
ou corriger le lien en saisissant un ID IGDB importé, ou revenir en mode automatique.
Ces liens n'autorisent ni l'import ni l'exécution d'une archive non vérifiée.


## 0.2.5 — Connexion IGDB et transferts

Crée une application confidentielle dans https://dev.twitch.tv/console/apps,
génère son Client Secret et saisis les deux champs dans Sources du serveur.
Le serveur conserve les identifiants dans sa base de données locale privée;
le jeton OAuth reste en mémoire et est renouvelé automatiquement. Ne partage
pas le dossier de données du serveur. Aucun secret n'est envoyé aux clients.
La recherche IGDB permet d'importer une fiche choisie; le bouton de liaison
par lots traite jusqu'à 25 références non liées à la fois. Seuls les résultats
non ambigus sont utilisés. Les conflits restent à corriger manuellement.

Dans le client 0.2.5, Téléchargements et Catalogue affichent la progression,
le débit, le temps restant et les commandes Pause, Reprendre et Réessayer.
Les archives sont reprises par HTTP Range avec vérification d'identité ETag;
les dossiers conservent leurs blocs sur disque. Un import en cours sur le
serveur n'est pas suspendu par une pause du transfert client. Les fichiers
partiels sont conservés en cas d'interruption; après fermeture de l'application,
relancer le téléchargement et choisir exactement la même destination.
Les anciens serveurs ne proposent pas la reprise des archives.
