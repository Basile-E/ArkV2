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


## 0.2.7 — Indexation IGDB en arrière-plan

Dans le serveur, configure IGDB puis clique une seule fois sur **Indexer toutes les références**.
Le serveur parcourt toutes les références des sources actives (pas l’intégralité de la base mondiale IGDB), même si la page est fermée. Il regroupe les recherches de même titre normalisé et mêmes identifiants, traite une requête à la fois avec un intervalle minimal de 350 ms et respecte Retry-After. Les erreurs temporaires déclenchent une reprise automatique.

La progression, les résultats et les corrections sont enregistrés dans arkv2.sqlite. Après redémarrage, le traitement reprend si activé ; les nouvelles références sont traitées sans refaire les recherches enregistrées. Les résultats ambigus et sans résultat sont conservés ; la revue permet de confirmer une fiche ou de faire une recherche manuelle. « Retenter les non-résolues » relance seulement ces recherches. Les corrections manuelles sont prioritaires.

**Exporter les associations** produit igdb-mappings.json : fiches, références hachées, associations et résultats. Aucun identifiant Twitch, secret, token, réglage ou URL source n’est exporté. Réimporte ce fichier pour fusionner la sauvegarde avec la base locale, sans écraser les corrections manuelles existantes. Les associations restaurées sont protégées ; le bouton Auto de la recherche permet de les déverrouiller. Les identifiants IGDB/Twitch restent dans la SQLite existante : inutile de les ressaisir lors d’une mise à jour normale.


## 0.2.8 — Diagnostic du linker et interface serveur

Dans **Linker IGDB**, recherche une fiche du catalogue IGDB en ligne (ou des fiches locales déjà sauvegardées). La recherche est paginée par 50 et peut coexister avec l’indexation de fond. Sélectionne une fiche pour afficher ses métadonnées et inspecter les références de toutes les sources actives. Les résultats distinguent les liens existants, les correspondances exactes, les conflits, les titres proches et les exclusions. Le filtre sur les références permet de retrouver un titre ou une source différente.

**Lancer le linker sur ce jeu** enregistre uniquement les correspondances exactes sans conflit ; les associations ambiguës ou contradictoires restent à confirmer. Les références déjà liées à une autre fiche ne sont jamais réaffectées par ce bouton. **Associer / Réassocier** confirme une référence, même si le titre diffère. **Délier** conserve une exclusion persistante (y compris dans le JSON) pour empêcher une nouvelle association automatique. **Retour auto** retire l’exclusion ou le verrou manuel. Le diagnostic ne télécharge aucun fichier et ne révèle aucun lien de téléchargement.

L’interface est organisée en Vue d’ensemble, Catalogue, Sources, Linker IGDB, Transferts et Paramètres. Les fiches et liens 0.2.7 restent dans la SQLite existante. Les sauvegardes JSON 0.2.7 restent importables ; les exclusions ajoutées en 0.2.8 nécessitent cette version ou une version ultérieure.


## 0.2.9 — Réinitialisation complète du linker

Dans Linker IGDB, **Tout réinitialiser…** demande une confirmation avant d’effacer les fiches canoniques, associations (manuelles incluses), exclusions et résultats de l’indexation. La tâche d’arrière-plan est arrêtée ; même une réponse IGDB déjà en cours ne peut pas repeupler la base après le reset. Les sources d’index, archives, réglages, comptes et identifiants Twitch ne sont pas modifiés. Exporte les associations avant cette action si tu veux pouvoir les restaurer. Clique ensuite sur **Indexer toutes les références** pour repartir de zéro.


## 0.2.10 — Télécharger une archive associée

Le linker et l'import d'archives restent deux opérations distinctes. Dans le diagnostic IGDB, chaque référence affiche le motif exact d'indisponibilité, le domaine HTTPS, la taille et la présence d'un SHA-256. **Resynchronise les sources ajoutées avant cette version** : les anciens instantanés ne conservaient pas les URL des archives rejetées.

- Une archive directe provenant d'une origine HTTPS explicitement autorisée, avec SHA-256 valide, est importable. Si sa taille n'est pas renseignée, le serveur exige une longueur HTTP exacte et bornée ; l'empreinte doit correspondre.
- Une archive ZIP/7z/RAR/TGZ légitime sans empreinte publiée exige une confirmation individuelle dans le linker (Autoriser cette archive). La validation porte sur la référence et les métadonnées exactes, et doit être renouvelée en cas de modification. Elle ne s'applique pas simplement à tout un hébergeur. Le serveur vérifie la longueur, les octets reçus et la signature de format, calcule le SHA-256 et conserve l'empreinte pour vérifier le transfert au client. Cela ne prouve ni l'authenticité du contenu, ni son innocuité. N'autorise que des fichiers auxquels tu as légalement accès et des origines de confiance.
- Une empreinte fournie mais invalide ou différente n'est jamais ignorée. Les URL indirectes, les torrents/magnets, les hébergeurs non autorisés, les redirections, les archives sans longueur déterminable et les exécutables sans empreinte restent non pris en charge.
- La résolution IGDB privilégie l'archive vérifiée, et peut utiliser un autre lien associé sans Steam ID contradictoire lorsque la référence portant le Steam ID ne propose pas de fichier. Aucun changement de protocole du client Ark n'est nécessaire.
- Les autorisations de fichiers sont conservées dans SQLite indépendamment des associations IGDB ; le bouton Retirer l'autorisation bloque les futurs imports (les fichiers déjà acquis restent dans la bibliothèque).
