# ArkV2 0.2.0 — Sources

Dans Configuration du serveur, autoriser une origine HTTPS par ligne pour le répertoire, les index et les fichiers. Utiliser uniquement des domaines de confiance et des contenus autorisés. Toute personne pouvant joindre le serveur peut demander les imports du catalogue public. Les fichiers restent stockés sur le serveur.

Dans Catalogue → Sources, coller l’URL d’un répertoire, cliquer sur Parcourir puis sur + Ajouter. Pour un index seul, utiliser Ajouter cet index. Un répertoire est un fichier JSON hébergé par l’opérateur. Aucun annuaire tiers n’est imposé.

```json
{"sources":[{"name":"Démo","url":"https://games.example/index.json","categories":["Puzzle"],"platforms":["Windows"],"count":1,"rating":{"average":4.2,"total":12},"status":["Trusted"]}]}
```

Les avis et badges sont déclaratifs. Remplacer les exemples par ses propres données. Un index Hydra utilise downloads et uris. Pour Ascendara, utiliser un tableau ou games avec game, category et download_links. ArkV2 accepte aussi games avec title, file et source contenant url, bytes et sha256.

```json
{"name":"Démo","downloads":[{"title":"Puzzle","platform":"Windows","categories":["Puzzle"],"uris":["https://games.example/puzzle.zip"],"bytes":12345,"sha256":"REMPLACER_PAR_64_CARACTERES_HEXADECIMAUX"}]}
```

Seul le premier lien direct compatible est utilisé. Sans taille exacte en octets, empreinte SHA-256 et nom de paquet compatible, la fiche reste consultable. Les sources ne déclenchent ni extraction ni exécution. Le serveur vérifie les octets et le SHA-256 avant publication. Le nom stocké dérive de l’empreinte.

Les index sont conservés dans SQLite et actualisés après six heures, avec vérification toutes les 30 minutes. Une erreur conserve le dernier index valide. Retirer une source conserve les archives déjà téléchargées. Limites : 32 sources, 8 Mio par index, 5 000 entrées cumulées avant fusion et 5 000 résultats publics avec priorité aux jeux locaux. La fusion des index utilise titre, plateforme et version. Les liens ne sont pas publiés dans le catalogue client.
