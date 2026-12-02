# Montage vidéo : passation

État au 18 novembre 2026. Ce document résume ce qui est fait, ce qui a été décidé et ce qui reste à faire pour reprendre le montage vidéo d'OchoCast.

## Branches

| Branche | Base | Contenu |
|---------|------|---------|
| `feat/video-editing-foundation` | `main` | Modèle de données, règles, API du montage (6 commits) |
| `feat/video-edit-render` | `feat/video-editing-foundation` | Rendu FFmpeg, lecture de la version montée, CI, environnement local, documentation, maquette (15 commits, 21 depuis `main`) |
| `feat/video-edit-ui` | `feat/video-edit-render` | **Obsolète**, voir ci-dessous. Interface de montage, lecture de l'original, pré-découpage |
| `feat/video-edit-preview` | `feat/video-edit-ui` | **Branche de référence** : tout le montage, y compris l'interface, les corrections de recette, l'aperçu pendant l'édition et les corrections de lint et de build |

**Branche de référence : `feat/video-edit-preview`.** Elle contient tout le montage : le socle, le rendu, l'interface et les corrections de recette (session expirée sur la page vidéo, audio des jonctions du rendu, libellés). S'y ajoutent l'aperçu pendant l'édition et les corrections qui font passer le lint et le build de la CI (`CI=true npm run build`). Elle est à jour sur `origin`. Les pull requests devront être découpées à partir d'elle, jamais à partir de `feat/video-edit-ui`.

**`feat/video-edit-ui` est obsolète.** Il ne faut plus s'en servir, ni y reporter de corrections :
- sa branche distante est en retard : sur `origin`, elle s'arrête à `11e140a`. Les 5 commits suivants (corrections de recette et note sur le port 5432) n'existent qu'en local et ne seront pas poussés ; ils sont tous dans `feat/video-edit-preview` ;
- sa CI échouerait : l'étape « Lint » sur les erreurs `import/first` de `videoEdit.test.tsx` et `testing-library/prefer-find-by` de `SilenceAnalysisPanel.test.tsx`, et le build, que la CI lance avec `CI=true` (avertissements traités comme des erreurs), sur les deux `react-hooks/exhaustive-deps` de `SilenceAnalysisPanel.tsx`. Ces erreurs sont corrigées dans `feat/video-edit-preview` (commits `74c37b7` et `4b75c67`).

Les branches sont poussées sur `origin` (sauf les 5 derniers commits locaux de `feat/video-edit-ui`, voir ci-dessus). Aucune pull request n'est ouverte et rien n'est fusionné. Le push d'une branche ne lance aucun workflow : `ffmpeg-serverless.yml`, qui couvre ce code, tourne à l'ouverture d'une PR vers `main`.

`main` a avancé depuis le départ des branches. L'état de la fusion au 2 décembre 2026 est dans la section « Passation du 2 décembre 2026 » en fin de document. La migration `1794470400000-AddContentSearch` de `main` est postérieure aux nôtres et ne touche pas les mêmes tables.

## Documentation de référence

- `docs/docs/documentation/utilisation/04-montage-video.md` : principe, règles, modèle de données, API, erreurs, rendu, reprise sur erreur, tests.
- `ffmpegServer/SERVERLESS.md`, section « Rendu des montages » : fonctionnement du worker, liste de ce qu'il faut créer dans ops-architecture-lab, variables, dimensionnement, environnement local.
- `backend/.env.example` et `ffmpegServer/.env.example` : variables du rendu.
- `docs/montage-video/maquette/` : maquette HTML (à ouvrir dans un navigateur) et captures des 4 écrans.

## État d'avancement

Terminé, testé et documenté :

- **Socle** : tables `video_edit`, `video_edit_segment`, `video_edit_text_layer` (migration `1793638092000-CreateVideoEdits`). API sous `/api/videos/:videoId/edit` : `POST` (créer), `GET` (lire), `PUT` (tout enregistrer et lancer le rendu), `GET render-status`, `POST revert`.
- **Rendu FFmpeg** : table `video_edit_render_job` et colonne `rendered_duration` (migration `1793891216000-AddVideoEditRenderJobs`). File dédiée, mode `render` de l'image FFmpeg (`FFMPEG_WORKER_MODE=render`), police DejaVu dans l'image, sortie HLS 360p, 480p et 720p dans `<videoId>/edits/<jobId>/`.
- **Lecture** : `GET /api/videos/media/:id` renvoie la version montée quand elle est prête. `GET /api/videos` ajoute `edited` et `renderedDuration` à chaque vidéo.
- **Plafond** de 45 minutes de vidéo montée (`VIDEO_EDIT_MAX_DURATION_SECONDS=2700`).
- **Nettoyage** : les fichiers d'un rendu que plus personne ne lit sont supprimés 24 h après la fin du job. La suppression définitive d'une vidéo par un admin supprime aussi ses rendus.
- **Test de bout en bout en local** réussi : montage de 3 passages avec 2 textes rendu en 36 s, lecture de la version montée, retour à l'original (l'ancienne adresse répond `404`), échec volontaire sur original absent (`failed`, `invalid_source`, une seule tentative), puis nouveau rendu réussi après restauration de l'original.

Interface ajoutée sur `feat/video-edit-ui` (voir mise à jour ci-dessous). Déploiement non effectué.

## Décisions produit

- **Un seul montage par vidéo.** Le montage est non destructif : l'original n'est jamais modifié et on peut toujours revenir à l'original.
- **Édition côté client, enregistrement global.** Tout s'édite dans l'interface, puis un seul `PUT` enregistre tout le montage en une transaction, avec un numéro de version (verrou optimiste : `409` si quelqu'un a modifié le montage entre-temps), et déclenche le rendu. Pas de brouillon enregistré. Pas d'annulation d'un traitement en cours dans cette version.
- **Textes.** Un texte est rattaché à un passage et le suit quand on déplace le passage. Position : `top`, `center` ou `bottom`. Couleur : `white`, `black` ou `green`. Pas de taille ni de fond. 3 lignes de 40 caractères au maximum.
- **Limites.** 100 passages, 10 textes par passage, vidéo montée de 45 minutes au maximum (provisoire, à mesurer en préproduction). Découpe : 5 s minimum de chaque côté dans l'interface, 1 s minimum côté serveur.
- **Droits.** Le créateur de la vidéo et les admins. Refus en `403`.
- **Spectateurs.** Ils voient la version montée une fois prête, et gardent la précédente (ou l'original) pendant un nouveau rendu. Les sous-titres sont masqués sur la version montée ; le recalage sur la version montée est à faire plus tard.
- **Vidéos sans original.** Les anciennes vidéos dont le fichier original n'a pas été conservé ne sont pas montables (`409`). Le nombre de vidéos concernées n'est pas encore connu en production.

## Points ouverts

1. **Interface** : à construire d'après la maquette. L'API est prête. Elle doit appliquer la règle des 5 s, que le serveur ne vérifie pas (il impose 1 s).
2. **Déploiement dans ops-architecture-lab** (équipe infra) : file de rendu et sa file d'échec, clés, conteneur en mode `render`, déclencheur, autoscaling, alertes. La liste précise est dans `ffmpegServer/SERVERLESS.md`, section « À créer dans ops-architecture-lab ». Le backend et sa migration doivent être déployés avant que des messages arrivent dans la file.
3. **Mesure en préproduction** : vérifier que deux encodages d'une vidéo montée de 45 minutes tiennent dans le délai du worker (55 minutes), puis confirmer ou baisser `VIDEO_EDIT_MAX_DURATION_SECONDS`.
4. **Réglages infra à trancher** : nombre maximal de conteneurs de rendu (2 proposés en préproduction pour commencer), nombre de relivraisons avant la file d'échec (aligné pour l'instant sur la fusion), clés dédiées à la file de rendu ou réutilisation de `TRANSCODING_QUEUE_*`.
5. **Vidéos sans original** : compter les vidéos concernées en production avec la requête SQL de la doc (section « Vidéos sans original »), puis décider s'il faut prévenir les créateurs.
6. **Sous-titres** : spécifier puis faire le recalage sur la version montée.
7. **Revue et fusion** : rattraper `main` dans `feat/video-edit-preview` (5 conflits, voir « Passation du 2 décembre 2026 »), puis ouvrir les PR à partir de cette branche.

## Pièges connus

- **Le statut `draft` n'est pas un brouillon.** C'est l'état d'un montage tout juste créé (toute la vidéo, sans texte) ou remis à zéro par un retour à l'original. Rien n'est enregistré entre deux `PUT`.
- **Vidéo de plus de 45 minutes** : `POST` crée un montage qui couvre toute la vidéo, donc au-delà du plafond. L'interface doit le faire raccourcir avant le premier `PUT`, sinon `400`.
- **Identifiants instables** : chaque `PUT` remplace tous les passages et textes, avec de nouveaux identifiants. L'interface ne doit pas s'y fier d'un enregistrement à l'autre.
- **`409` a plusieurs sens** : montage déjà créé, vidéo pas encore prête, vidéo sans original, version périmée, rendu en cours. Le `message` de la réponse les distingue.
- **`503` au `PUT`** : sans `VIDEO_EDIT_RENDER_QUEUE_URL`, le rendu est désactivé et rien n'est enregistré.
- **Port 8084 occupé** : le worker de rendu local écoute par défaut sur 8084, qui peut être pris par un autre logiciel. Voir `ffmpegServer/SERVERLESS.md` : changer le port dans `docker-compose.yml` et `LOCAL_RENDER_BRIDGE_WORKER_URL`.
- **Port 5432 occupé par un PostgreSQL installé sur la machine** : le conteneur `ochocast-db` publie aussi 5432, mais les connexions à `127.0.0.1:5432` atteignent alors le PostgreSQL du système, qui refuse l'utilisateur du `.env` (`password authentication failed for user "admin"`, alors que le mot de passe est bon dans le conteneur). `netstat -anv -p tcp | grep LISTEN | grep '\.5432 '` montre ce qui écoute. Sans toucher à l'un ni à l'autre, ajouter un relais sur un port libre vers le conteneur, puis lancer le backend avec `PG_HOST=127.0.0.1 PG_PORT=55432` en variables du processus (le `.env` reste inchangé). Arrêter le relais après le test (`docker stop ochocast-local-pgproxy`) :
  ```bash
  docker run -d --name ochocast-local-pgproxy --network dev-tools_default \
    -p 127.0.0.1:55432:5432 alpine/socat:latest \
    tcp-listen:5432,fork,reuseaddr tcp-connect:ochocast-db:5432
  ```
- **Base locale** : avec `NODE_ENV=development`, TypeORM crée les tables à partir des entités (`synchronize`), sans les contraintes `CHECK` des migrations. Les tests PostgreSQL (voir plus bas) passent, eux, par les vraies migrations. La chaîne complète des migrations échoue sur une base vide (`chat_messages`), problème antérieur au montage. Ne pas lancer `migration:run` sur la base locale existante sans vérifier son schéma (voir `dev-tools/LOCAL_FFMPEG_QUEUE.md`).
- **Comptes Keycloak locaux** : les mots de passe des utilisateurs de `dev-tools/localKeycloak/config/realm-export.json` peuvent ne pas fonctionner. Créer un utilisateur de test dans `local-realm` depuis la console d'administration (`http://localhost:8080`) et le supprimer après.
- **Disque plein** : MinIO répond `507` quand le disque du Mac est plein. Le build de l'image FFmpeg et le cache Docker prennent beaucoup de place ; libérer de l'espace avant le test.
- **Tests qui échouent sans rapport avec le montage** : `src/transcription/transcription.spec.ts` (module `undici` absent), les tests FFmpeg du worker sans FFmpeg installé (`spawn ffmpeg ENOENT`), et un test de débit d'envoi HLS (`hls-upload.test.ts`) instable sur une machine chargée.

## Lancer les tests

Sans Docker :

```bash
cd backend && npx tsc --noEmit -p tsconfig.json && npx jest tests/video-edits
cd ffmpegServer && npx tsc --noEmit && npm test
```

Les tests du worker qui encodent vraiment demandent FFmpeg et la police DejaVu (`apt install ffmpeg fonts-dejavu-core`, ou dans l'image Docker). Les tests PostgreSQL du montage demandent une base dédiée : voir la section « Tests » de `04-montage-video.md`. En CI, le job `backend-contract` leur donne leur propre base (`VIDEO_EDIT_TEST_DATABASE_URL`).

## Environnement local

Prérequis : Docker démarré, une dizaine de Go libres, `backend/.env` et `ffmpegServer/.env` remplis d'après les `.env.example` (mêmes `TRANSCODING_DISPATCH_SECRET` et `TRANSCODING_CALLBACK_SECRET` des deux côtés).

1. Services (Keycloak, MinIO, PostgreSQL, ElasticMQ avec les files `ochocast-local-ffmpeg` et `ochocast-local-render`) :
   ```bash
   cd dev-tools && docker compose up -d
   ```
2. Workers FFmpeg (transcodage sur 8081, rendu sur 8084) :
   ```bash
   cd ffmpegServer && docker compose up --build -d
   curl http://localhost:8081/health && curl http://localhost:8084/health
   ```
3. Backend, avec le provider `local` et la file de rendu dans `backend/.env` :
   ```dotenv
   TRANSCODING_QUEUE_PROVIDER=local
   VIDEO_EDIT_RENDER_QUEUE_URL=http://127.0.0.1:9324/000000000000/ochocast-local-render
   # Seulement si le worker de rendu n'est pas sur 8084 :
   # LOCAL_RENDER_BRIDGE_WORKER_URL=http://127.0.0.1:8085/
   ```
   ```bash
   cd backend && npm run start:dev
   ```
4. Frontend, si besoin : `cd frontend && npm start`.

Le détail de la file locale (transcodage) est dans `dev-tools/LOCAL_FFMPEG_QUEUE.md`.

## Test de bout en bout

Avec l'environnement local lancé et un jeton Keycloak d'un utilisateur créateur de la vidéo (`Authorization: Bearer …`). Toutes les routes sont préfixées par `http://localhost:3001/api`.

1. **Vidéo** : publier une vidéo de 20 à 30 s depuis l'interface. Attendre `transcoding_status: "ready"` dans `GET /videos?id=<videoId>`.
2. **Montage** : `POST /videos/<videoId>/edit` (statut `draft`, `version: 1`).
3. **Rendu** : `PUT /videos/<videoId>/edit` avec `version: 1` et 2 ou 3 passages dans le désordre, dont certains avec un texte (exemple de corps dans `04-montage-video.md`). Suivre `GET /videos/<videoId>/edit/render-status` : `pending`, `processing`, puis `ready`.
4. **Lecture** : `GET /videos?id=<videoId>` renvoie `edited: true` et `renderedDuration` proche de la somme des passages (à quelques centièmes de seconde près). `GET /videos/media/<videoId>` renvoie une adresse `.../e-<jobId>/master.m3u8` lisible ; vérifier dans le lecteur l'ordre des passages et les textes. `GET /videos/subtitle/<videoId>` renvoie `null`.
5. **Retour à l'original** : `POST /videos/<videoId>/edit/revert`. `edited` repasse à `false`, l'original est servi, et l'ancienne adresse `e-<jobId>` répond `404`.
6. **Échec volontaire** : dans MinIO (bucket `media`), déplacer l'original `<videoId>/source/original.*` hors de son chemin, puis faire un `PUT`. Le rendu passe `failed` dès la première tentative, avec l'erreur `invalid_source`.
7. **Reprise** : remettre l'original en place et refaire un `PUT` avec la version renvoyée par `GET /videos/<videoId>/edit`. Le rendu repasse `ready`.
8. **Nettoyage** : supprimer la vidéo de test, ses objets MinIO (`<videoId>/`) et l'utilisateur Keycloak de test, puis arrêter les conteneurs.

## Reprise interface : lecture de l’original

La route protégée `GET /api/videos/:videoId/edit/source` permet au créateur et aux administrateurs de lire l’original même après un rendu, sans exiger de montage existant. L’éditeur doit l’utiliser plutôt que la route de lecture des spectateurs.

**Décision produit à valider avec le client, hors de cette implémentation :** pour une vidéo HLS, l’original reste publiquement lisible par son chemin même lorsqu’un montage est actif. Un créateur qui coupe un passage sensible peut croire que ce passage est caché. La nouvelle route ne change pas cette accessibilité.

## Interface livrée sur feat/video-edit-ui

- Découpage : `VideoEditPage` (chargement, enregistrement, suivi), `EditPreview`, `SegmentTimeline`, `TextLayerEditor`, `RevertVideoButton` ; fonctions pures dans `editorState.ts`.
- État local : version du serveur, passages avec clés temporaires, textes imbriqués, position de lecture et sélection. Aucun brouillon enregistré ; un seul PUT global.
- Intégration : route protégée du frontend, accès depuis la page vidéo, droits créateur/admin, badge et durée montée dans les vignettes, confirmation du retour à l’original, sous-titres masqués sur la version montée.
- Règle confirmée pendant la reprise : un texte traversant une coupe est conservé sur chaque nouveau passage avec ses temps ajustés ; les moitiés de moins de 0,5 s sont supprimées, 0,5 s exactement est conservé. Une coupe dépassant 10 textes sur un passage est refusée avec un message explicite avant l’envoi.
- Maquette : suppression du bouton d’annulation du traitement conformément à la règle explicite de cette version ; lecture réelle, déplacements effectifs et commandes au clavier remplacent la simulation HTML.
- Vérification : TypeScript, tests frontend ciblés et build de production ; contrôle visuel desktop/mobile avec API simulée et vidéo synthétique, lecture continue, transition entre passages, glisser-déposer et réordonnancement au clavier. La recette réelle complète frontend → backend → file → worker reste à exécuter sur un environnement lancé et configuré.
- Environnement : utiliser le Node 22 déjà installé via nvm si le Node Homebrew échoue sur `libsimdjson.30.dylib`. Le build est validé avec le plugin ESLint désactivé : le cache de `node_modules` est hors du périmètre d’écriture et la commande ESLint autonome rencontre une incompatibilité de plugin existante. Aucune dépendance n’a été ajoutée.
- Reste : pré-découpage à valider avant code, infrastructure, recette en préproduction et mesure des deux encodages de 45 minutes. Voir `PREDECOUPAGE.md` et `MESSAGE-OPS.md`.

### Détail du problème ESLint local (18 novembre 2026)

Le build standard échoue à écrire `frontend/node_modules/.cache/.eslintcache` (`EPERM`, dépendances locales liées hors du périmètre d’écriture). Le lancement autonome d’ESLint depuis la racine rencontre ensuite `@typescript-eslint/no-unused-expressions: Cannot read properties of undefined (reading allowShortCircuit)` avec les versions installées. Depuis `frontend/`, la configuration racine résout aussi incorrectement `frontend/frontend/tsconfig.json`.

Contournement de vérification utilisé : Node 22 via nvm, `npx tsc --noEmit`, tests ciblés, puis `CI=true DISABLE_ESLINT_PLUGIN=true npm run build`. Il valide compilation et build, **pas ESLint**. Aucun paquet ni fichier de dépendances n’a été modifié pour contourner ces problèmes.

## Recette UI avec worker réel (18 novembre 2026)

Recette complète effectuée sur le build réel du frontend avec Keycloak, PostgreSQL, MinIO, ElasticMQ et les workers FFmpeg de cette branche : trois passages réordonnés, texte coupé en deux, rendu `ready` en 21,079 s, lecture HLS et textes vérifiés, retour à l’original, puis échec volontaire `invalid_source` en une tentative. Source originale conservée et métadonnées de test restaurées. Voir [le compte rendu détaillé](RECETTE-LOCALE-2026-11-18.md).

Une correction UI ajoute un chargeur compact : le statut ne doit pas être repoussé sous le premier écran par un chargeur de 100vh. Vérifié sur un nouveau rendu réel après l’échec volontaire, avec suivi `pending → processing → ready`, puis nouveau retour à l’original. TypeScript, 31 tests frontend ciblés et build réussis (limite ESLint inchangée). Le pré-découpage a ensuite été implémenté (voir la mise à jour ci-dessous) ; son exécution, l’attente pour 45 minutes et le stockage sont décrits dans [PREDECOUPAGE.md](PREDECOUPAGE.md). La condition d’essais sur de vrais lives reste ouverte tant que le corpus n’est pas fourni.

Les données de recette, initialement conservées pour revue, ont ensuite été nettoyées après autorisation (voir la mise à jour ci-dessous). Le `.env` existant est inchangé : pour cette recette, **provider, endpoint, URL de file et clés** ont tous été remplacés par les valeurs locales dans le processus backend.

## Nettoyage et révision du pré-découpage

Après autorisation explicite et présentation de l’inventaire, les données dédiées à la recette ont été nettoyées : vidéo et lignes associées, utilisateur PostgreSQL/Keycloak, 102 objets MinIO et traces temporaires. Les autres vidéos/comptes et le fichier source de Downloads sont conservés. Le compte rendu de recette reste dans le dépôt.

La proposition initiale de file d’analyse séparée est remplacée par la recommandation **job d’analyse typé dans la file et le déploiement de rendu existants**, sans nouvelle ressource ops. `PREDECOUPAGE.md` compare ce choix au pré-calcul à l’upload (utile pour les futurs uploads mais insuffisant pour le stock) et à une isolation dédiée (non retenue tant que les mesures de charge ne l’imposent pas). PostgreSQL et l’attente avec progression restent validés. L’option B a ensuite été implémentée ; les vrais lives de validation seront fournis plus tard et resteront hors dépôt.

## Pré-découpage option B implémenté — déploiement coordonné

La première version utilise le worker **mode render** et sa file existante. Aucun nouveau conteneur, aucune nouvelle file ni aucun nouveau trigger à créer en production. La table `video_edit_analysis_job` conserve le cache 24 h, les demandes actives et leurs baux. Le frontend laisse choisir les propositions sans sauvegarde automatique ; « sans audio » et « aucun silence » sont des résultats normaux. Voir `PREDECOUPAGE.md` pour le contrat et les tests.

### Ordre impératif pour backend et worker

Backend et worker forment une même livraison fonctionnelle ; **ne pas activer l’émission de jobs d’analyse avec un parc mixte**.

1. Garder `VIDEO_EDIT_ANALYSIS_ENABLED=false` (défaut) et appliquer la migration `1795000000000-AddVideoEditAnalysis` après les migrations existantes.
2. Déployer le backend avec les routes d’analyse et callbacks. Garder la publication désactivée. Les rendus existants sans champ `type` restent compatibles.
3. Mettre à jour **toutes** les instances du déploiement FFmpeg `render` avec l’image acceptant les messages typés, en laissant finir les rendus engagés ; même file, même trigger. Régler `VIDEO_EDIT_ANALYSIS_TIMEOUT_MS=300000` côté backend et worker, inférieur au timeout du rendu.
4. Vérifier santé, compatibilité d’un rendu classique, analyse générée et callbacks, puis activer `VIDEO_EDIT_ANALYSIS_ENABLED=true` sur le backend. Déployer le frontend avec le panneau de propositions dans cette fenêtre coordonnée.
5. Pour revenir en arrière : suspendre les nouvelles demandes au point d’entrée, vérifier d’abord qu’aucune demande ne reste à publier (`pending` avec `publishedAt IS NULL`), puis désactiver le flag, laisser terminer/drainer les analyses et rendre inoffensives les redélivrances avant de remettre un ancien worker. Le flag désactive aussi la reprise de publication ; conserver le nouveau backend/worker le temps de résoudre tout élément d’outbox non publié. Ne pas retirer le nouveau routage tant que des messages typés peuvent encore être livrés.

### Types inconnus et anciens workers

Le discriminant `type: silence_analysis` est inclus dans la signature HMAC. Ces messages n’ont **ni editId ni version** : un worker antérieur à cette fonctionnalité les rejette avec HTTP 400 par sa validation de rendu au lieu d’exécuter un faux montage. Le nouveau routage rejette aussi explicitement tout type inconnu, même s’il porte des champs de rendu. Après rejet, le slot HTTP est libéré et le processus reste sain ; les tests vérifient le traitement du message suivant.

Un rejet n’est pas un acquittement : le trigger peut relivrer le message puis l’envoyer en DLQ. Il ne faut donc pas utiliser ce rejet comme stratégie de déploiement. On ne peut pas ajouter rétroactivement une capacité à un ancien binaire : la garantie opérationnelle repose sur la désactivation de publication pendant la mise à jour de **tous** les workers, puis sur leur vérification avant activation. Surveiller la DLQ en cas de rollback ou de version inattendue.

Budget d’exécution par analyse : **5 minutes**, configurable de 1 s à 10 minutes et imposé aussi pendant le téléchargement ; l’attente derrière les rendus est distincte et expliquée à l’écran. Les baux expirés sont repris sans attendre la visibilité partagée de 3 900 s. Trois tentatives au maximum pour les erreurs temporaires ; timeout et original invalide sont définitifs pour la demande.

Vérifications : tests générés FFmpeg, PostgreSQL réel/concurrence/cache et HTTP, tests frontend, recette réelle avec trois médias générés et cache confirmé. Les vrais lives (dont un sans audio) et la mesure de 45 minutes restent attendus ; ne pas annoncer de performance de production à partir des petits médias générés. Tous ces médias restent hors dépôt.

Résultats finaux de cette version : **141 tests backend, 41 tests frontend, 36 tests worker dans Docker**, TypeScript sur les trois projets et build frontend réussis (limite ESLint inchangée). La recette réelle d’analyse sur médias générés est décrite dans [RECETTE-ANALYSE-2026-11-18.md](RECETTE-ANALYSE-2026-11-18.md). Les fixtures, leur utilisateur et les buckets/base dédiés ont été nettoyés après annonce du périmètre ; les 10 vidéos de la base applicative originale et `Downloads/videoTest.mp4` sont inchangés.

## Aperçu du montage pendant l'édition (feat/video-edit-preview, 23 novembre 2026)

Branche créée depuis `feat/video-edit-ui`, **non poussée**. Le détail du fonctionnement, ses limites et le tableau des écarts avec le rendu sont dans `04-montage-video.md`, section « Aperçu pendant l'édition ».

- **Ce qui change** : l'aperçu de l'éditeur joue le montage non enregistré à partir de l'original (`edit/source`), avec un seul lecteur. Il enchaîne les passages image par image, saute entre les passages non contigus et s'arrête après le dernier. Le compteur et la barre sont en temps du montage. Les textes s'affichent comme dans le rendu (police, taille, interligne, contour, alignement). Un interrupteur Original / Montage complète l'ensemble.
- **Robustesse** : un indicateur reste affiché jusqu'à ce que le lecteur soit prêt. Après 8 s sans démarrage suivant « Lire », après un refus du navigateur ou après un échec de lecture, un message apparaît avec « Réessayer », qui relit `edit/source` puis recrée le lecteur. `utils/session.ts` (`renewSession`) renouvelle un jeton expiré sans quitter la page ; il sert à la page vidéo et à l'éditeur, et il est testé seul.
- **Code** : les fonctions de temps sont pures et testées dans `editorState.ts` (`toSource`, `toMontage`, `passageAt`, `nextJump`, `visibleTexts`, `passageStarts`). Le composant est `EditPreview.tsx`, avec un faux lecteur dans ses tests.
- **Panne d'origine** (aperçu noir, Play sans effet) : non reproduite dans un Chrome neuf, où l'aperçu fonctionnait déjà. La cause la plus probable est un onglet ouvert avant des recompilations du serveur de développement. Les corrections rendent la panne visible et récupérable, sans prouver qu'elles suppriment cette cause exacte.
- **Limites acceptées** : une brève image figée, avec le son coupé, entre deux passages non contigus dans l'original. Mesurée de 33 à 150 ms dans Chrome en local, elle est à peine perceptible. Deux lecteurs en alternance la supprimeraient ; c'est à décider à l'usage, en particulier sur un réseau lent.
- **Piège** : le hook de pré-commit lance ESLint sur les fichiers modifiés, et ESLint refuse désormais les `any` restés dans les anciens fichiers de l'éditeur. Il faut les typer plutôt que contourner le hook.

### Recette dans Chrome (23 novembre 2026)

Faite dans un Google Chrome au profil vierge, piloté par Playwright, sur l'application locale (Keycloak, PostgreSQL, MinIO, workers). **Aucune écriture en base** : toute requête autre qu'une lecture vers un montage était bloquée. Aucune n'a été tentée.

| Scénario | Résultat |
|---|---|
| ef0db5fc, sans audio, montage enregistré de 3 passages réordonnés | Les 30 s jouées dans l'ordre, arrêt sur « 00:30 / 00:30 », aucun audio décodé |
| aa18a8b7, avec son, coupé à 8 et 16 s, 3e passage remis en tête, un texte ajouté, sans enregistrer | Montage local joué dans l'ordre, texte visible de 00:00 à 00:04, arrêt sur « 00:25 / 00:25 », audio décodé |
| 7c436951, avec son, montage simulé dans le navigateur avec textes aux bornes | « Haut vert » en haut, en vert, de 00:00 à 00:02 ; « Fin du passage » en bas, en blanc, de 00:17 à 00:19 (fin exacte du passage) |
| Interrupteur | Montage 13 s → Original 3 s (« / 00:40 », sans textes, lecture sans saut) → retour au Montage à la même image |
| Média entièrement bloqué dans ce navigateur | « Impossible de lire l'original », « Lire » désactivé ; « Réessayer » relance la lecture |
| Segments sans réponse | « L'aperçu ne démarre pas » 8,5 s après « Lire » ; « Réessayer » relance la lecture |
| Saut entre passages non contigus | Image figée de 33 à 150 ms selon les essais (sauts de 17 à 190 ms) |

Quatre défauts n'apparaissaient qu'avec un vrai navigateur. Ils sont corrigés et couverts par des tests :
- un passage qui finissait avec l'original arrêtait tout le montage ;
- après un rendu lent de la page, le lecteur revenait en arrière vers une position qu'il avait lui-même transmise ;
- « Réessayer » ne relançait rien. React, en mode strict de développement, démonte une fois le nouveau lecteur et annule sa première requête. `react-player` diffère aussi tout nouveau chargement tant que le premier n'a pas abouti, et un `#fragment` masquait le `.m3u8` ;
- la demande de lecture était prise pour un démarrage, ce qui empêchait l'alerte des 8 s.

Une pause de 467 ms a été vue une fois au milieu d'un passage : c'est un chargement de segment HLS, pas un changement de passage. Les erreurs de console restantes ne viennent pas de l'aperçu : 401 sur les événements publiés avant connexion, chargement du thème interrompu par la navigation, 404 de requêtes annexes déjà présents avant ces changements, et requêtes bloquées volontairement par la recette.

## Passation du 2 décembre 2026

État de `feat/video-edit-preview` sur `origin` : `9637439`. La branche est la seule à reprendre ; rien n'est en attente en local.

### Clic sur l'image de l'aperçu

Commit `9637439`. Un clic sur l'image de l'aperçu lance la lecture, un second clic la met en pause, comme le bouton « Lire ». Le changement est local à l'aperçu (`EditPreview.tsx` et une règle `cursor: pointer` dans `videoEdit.module.css`).

- Le clic n'a aucun effet pendant le chargement de l'original, ni quand un problème est affiché (échec de lecture, ou lecture refusée par le navigateur avec « Réessayer »).
- Le bouton « Lire » reste la commande au clavier.
- 4 tests dans `EditPreview.test.tsx` : lecture puis pause par l'image, image et bouton utilisés l'un après l'autre, aucun effet pendant le chargement, aucun effet en cas d'échec ou de refus.
- Vérifié dans un Chrome isolé sur l'application locale : lecture au premier clic, pause au second, « Lire » fonctionne ensuite.

### Fusion avec main : à faire

`origin/main` a 8 commits que la branche n'a pas (recherche de contenu L3 à L6, durcissement du direct, renovate, test e2e). Aucune fusion n'a été faite. Une simulation (`git merge-tree`, sans toucher à l'arbre de travail) donne **5 fichiers en conflit** :

| Fichier | Résolution demandée |
|---|---|
| `frontend/src/locales/en/translation.json` | Garder les deux blocs : nos clés `videoEdit` et celles de la recherche |
| `frontend/src/locales/fr/translation.json` | Idem |
| `frontend/src/pages/globalSearch/globalSearch.tsx` | 1 bloc ; la branche n'y change que 2 lignes |
| `frontend/src/pages/videoMedia/videoMedia.tsx` | Garder le panneau de transcription de `main` et y ajouter notre logique de version montée : badge « Montée » et durée rendue, sous-titres masqués sur la version montée, boutons « Modifier la vidéo » et retour à l'original (créateur et admins), renouvellement de session sur un média en `401`, libellés traduits |
| `frontend/src/pages/videoMedia/videoMedia.test.tsx` | Garder les tests des deux côtés |

`backend/src/app.module.ts` passe **sans conflit** : `main` y ajoute `HealthController`, la branche `VideoEditsModule`, et la fusion garde les deux.

Fusionner `origin/main` dans la branche, sans rebase, puis relancer toutes les vérifications.

### Vérifications

- **Frontend**, sur `9637439` avant toute fusion : 111 tests sur 111, typage (`npx tsc --noEmit` depuis `frontend/`), lint tel que la CI le lance (`ESLINT_USE_FLAT_CONFIG=false npx eslint src --ext .js,.jsx,.ts,.tsx` : 0 erreur, 6 avertissements hors montage) et `CI=true npm run build` réussis.
- **Backend** : les tests n'ont pas été relancés récemment. Ils sont à relancer après la fusion avec `main`.

### Problème ouvert : l'aperçu ne démarre pas chez la Product Owner

Sur le navigateur de la Product Owner, la lecture de l'aperçu de l'éditeur ne démarre pas, ni avec « Lire » ni avec un clic sur l'image. Cause inconnue.

- Non reproduit dans Chrome : sur `aa18a8b7` et `7c436951`, l'original est servi sans erreur (playlists et segments en `200`), et la lecture avance à vitesse normale avec des images décodées jusqu'en 1280×720.
- Côté serveur, ses requêtes étaient authentifiées et sans erreur au moment du problème.
- À tester d'abord sur Safari, puis sur Firefox. Safari lit le HLS avec son lecteur natif, et non avec hls.js comme Chrome, d'où la piste prioritaire. Relever le navigateur, l'adresse de la page, ce qui s'affiche sous l'image et la console.

### Branche obsolète

`feat/video-edit-ui` est obsolète : ne pas y toucher, ne pas y reporter de corrections, ne pas pousser ses commits locaux. Voir la section « Branches ».
