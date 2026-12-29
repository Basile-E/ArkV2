# Ark Game Linker — ArkV2 0.2.11 (base 0.2.10)

Module original et indépendant des fournisseurs. Il compare uniquement des
métadonnées et les jeux locaux ou les catalogues dont l'opérateur dispose
légitimement. Il ne valide aucun droit d'accès ou archive et ne remplace ni
l'allowlist HTTPS, ni les approbations, ni la vérification d'intégrité.

## Architecture

- Source TypeScript : `packages/game-linker/src/index.mts`.
- Runtime ESM partagé : `server/game-linker.mjs`, généré avec Node 24.
- `npm run linker:build` puis `npm run linker:check` après toute modification.
- `node --test tests/gameLinker.test.cjs` pour les tests du moteur.
- SQLite garde `canonical_games`, `source_game_links` et les résultats IGDB.
  Les champs optionnels (identifiants GOG, plateformes et relations IGDB) sont
  ajoutés au JSON, sans migration destructive.
- Le serveur utilise le moteur pour l'indexation, la validation et les
  diagnostics. Le client partage la normalisation Unicode et la signature
  numérique; son regroupement historique et sa recherche Steam restent
  compatibles. Une fonction catalogue héritée assure la compatibilité des
  recherches existantes, mais ne décide pas d'une association canonique.

## Décisions

Un identifiant explicite correspondant vaut 100, un titre exact 98, un alias
officiel 95. Une date ou plateforme non vérifiée borne le score à 89. Les
conflits vérifiés annulent le score; les titres approchés restent à vérifier.
Les homonymes ne sont jamais départagés au hasard. Les éditions distinctes
restent distinctes sauf identifiant ou alias officiel; le moteur ne supprime
pas systématiquement les mots d'édition du titre canonique. Les scores ne
sont pas des probabilités calibrées.

Les dossiers et archives détectés par le scanner multi-racine entrent dans
la même file; seuls les titres et identifiants sont envoyés à IGDB. Les tags
explicites `[igdb-123]` et `[steam-123]` sont interprétés uniquement pour
les éléments locaux. Les archives de la racine principale qui sont listées
directement (hors scanner) peuvent être reconnues via les fiches déjà en cache.
Les associations manuelles, importées et exclusions sont conservées lors
des scans. Les anciennes décisions automatiques incompatibles sont remises
en attente; certains anciens groupes normalisés différemment sont recalculés.
La réinitialisation explicite reste destructive, avec confirmation existante.

## Fournisseurs

Le fournisseur IGDB existant charge aussi les titres localisés, plateformes
et relations de jeux. Les exports IGDB autorisés (y compris les fiches JSON
GameDB compatibles) peuvent être importés via le mécanisme existant de
fiches canoniques. GameDB n'est pas activé comme fournisseur HTTP automatique :
il faut valider les conditions d'utilisation des données avant cela.
Les identifiants GOG sont conservés comme chaînes pour éviter les pertes
de précision. Le module n'introduit aucun nouvel indexeur ni téléchargement.

## Déploiement

Le runtime est inclus dans la mise en paquet serveur Windows et Docker.
L'ancien client peut utiliser les nouvelles décisions serveur sans modification
de protocole; pour bénéficier de la normalisation unifiée dans son propre
catalogue, il faut reconstruire le client. La version 0.2.11 intègre ce moteur. Le workflow de publication ne construit
que le serveur Windows x64, après ses tests.
