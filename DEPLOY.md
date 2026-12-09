# Déploiement en ligne — Ziaida Palace PMS

## Prérequis

- Un VPS (Hetzner, DigitalOcean, OVH...) — 2 vCPU / 4 Go RAM suffisent largement.
- Docker et Docker Compose installés sur le VPS.
- Un nom de domaine avec un enregistrement DNS de type **A** pointant vers l'IP du VPS
  (ex: `pms.votredomaine.ma` → `123.45.67.89`).

## Étapes

1. Copier tout le dossier `ziadapalaceoriginal` sur le VPS (ex: `scp -r` ou `git clone` si le
   projet est poussé sur un dépôt).
2. Créer le fichier `.env` à partir de `.env.example` :
   ```
   cp .env.example .env
   ```
   Puis éditer `.env` :
   - `DOMAIN` → votre nom de domaine.
   - `PMS_ADMIN_PASSWORD` → définir un mot de passe d'au moins 12 caractères
     pour le premier démarrage d'une base vide. Le nom initial est `PMS_ADMIN_NAME` (défaut : Admin).
   - `PMS_TABLET_PAIR_PASSWORD` (optionnel) → secret d'association des tablettes.
   - `MONGODB_URI` (optionnel) → laisser vide pour SQLite.
3. Vérifier la configuration sans afficher les secrets, puis démarrer :
   ```
   docker compose config --quiet
   docker compose up -d --build
   ```
4. Caddy obtient automatiquement un certificat HTTPS (Let's Encrypt) pour votre domaine —
   aucune configuration manuelle nécessaire, ça peut prendre 1-2 minutes au premier démarrage.
5. Vérifier : `https://votredomaine.ma` doit afficher l'écran de connexion de l'app.

## Pointer les apps installées vers le serveur en ligne

- **App Windows (Electron)** : au lancement, définir la variable d'environnement
  `ELECTRON_APP_URL=https://votredomaine.ma` avant de démarrer l'app (ou reconstruire
  l'installeur avec cette valeur — voir `electron/main.js`).
- **App tablette (Android)** : dans `tablet/capacitor.config.ts`, définir
  `CAPACITOR_APP_URL=https://votredomaine.ma` avant de lancer `npx cap sync android`,
  puis reconstruire l'APK.
- Les deux apps doivent utiliser une URL **https://** — jamais http:// une fois en ligne.

## Mise à jour automatique de l'app Windows (Electron)

L'app desktop se met à jour **toute seule** en arrière-plan (téléchargement silencieux,
installation au redémarrage suivant) — plus besoin de redistribuer un installeur à la main
à chaque poste. Après une modification dans `electron/` :

1. Augmenter la version dans `electron/package.json` (`"version": "1.0.1"`, etc. — obligatoire,
   `electron-updater` compare les numéros de version pour savoir s'il y a une mise à jour).
2. Reconstruire :
   ```
   cd electron && npm run dist
   ```
3. Déposer les 3 fichiers générés dans `electron/dist/` sur le serveur, sous
   `server/public/desktop-updates/` (créer ce dossier s'il n'existe pas) :
   - `latest.yml`
   - `Ziaida Palace PMS Setup X.Y.Z.exe`
   - `Ziaida Palace PMS Setup X.Y.Z.exe.blockmap`
4. Redéployer le serveur. Les PC avec l'app déjà installée la récupèrent automatiquement
   dans les minutes qui suivent (vérification au lancement puis toutes les 4h).

Aucune action requise sur les PC — sauf la toute première installation, qui doit être faite
manuellement une fois (voir section précédente).

## Sauvegardes et restauration

### VPS Docker Compose avec SQLite

Planifier la sauvegarde du volume SQLite en cron depuis le dossier du projet :
```sh
0 3 * * * cd /chemin/vers/ziaida && BACKUP_DIR=/backups sh scripts/backup-db.sh
```

Le script crée un instantané cohérent même pendant les écritures, vérifie son
intégrité, puis conserve 30 jours de sauvegardes. L'archive contient les mots de
passe hachés : limiter les accès et garder une copie chiffrée hors serveur.

Pour restaurer :
1. Décompresser l'archive dans un environnement **isolé** et tester l'intégrité,
   la présence des réservations et factures, et la connexion d'un compte autorisé.
2. Pour une restauration réelle, prévoir une fenêtre de maintenance et créer
   une sauvegarde de l'état actuel. Arrêter le service app avec
   `docker compose stop app`.
3. Connecter le volume à un conteneur de maintenance. Conserver le fichier
   `ziada-palace.db` d'origine ainsi que ses éventuels fichiers `-wal` et
   `-shm` ensemble dans un dossier de retour arrière. Installer la copie validée
   sous `/app/data/ziada-palace.db`, sans réutiliser le WAL ou SHM de l'ancienne base.
4. Redémarrer le service et vérifier le parcours métier. En cas d'échec,
   arrêter de nouveau le service avant de remettre les fichiers d'origine.

### Render ou VPS avec MongoDB

Le script SQLite ne sauvegarde pas MongoDB. Prévoir un instantané Atlas ou un
export MongoDB complet couvrant notamment l'état et les collections
d'authentification, puis tester la restauration sur une base isolée.
Le script PowerShell d'export de l'état est uniquement compatible avec les
versions historiques à clé API : il ne sauvegarde pas les identifiants
d'authentification et ne remplace pas la sauvegarde MongoDB.

## Sécurité

- Le port de la base de données n'est **jamais** exposé publiquement (le service `app` n'a
  qu'un `expose: 3000` interne à Docker, aucun `ports:` public — seul Caddy est exposé sur 80/443).
- Les routes d'état exigent une session autorisée ; ne jamais utiliser une clé d'accès partagée dans le navigateur.
  Voir `UPGRADE-SECURITY.md` pour la migration d'une installation existante.
- Les mots de passe des comptes sont hachés (bcrypt) et stockés dans une table séparée
  (`account_auth`), jamais dans le blob d'état général — voir `server/db-sqlite.js`. Une
  migration automatique bascule tout ancien mot de passe en clair vers ce stockage haché
  au premier démarrage du serveur.
- Tout texte libre saisi par le personnel (nom client, téléphone, notes, adresse...) est
  échappé avant d'être inséré dans les documents imprimés (`escapeHtml()` dans
  `server/public/index.html`), pour empêcher l'injection de code dans les factures/reçus.
