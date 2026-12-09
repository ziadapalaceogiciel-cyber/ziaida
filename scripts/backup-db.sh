#!/bin/sh
# Exécuter depuis le répertoire du projet, sur l'hôte Docker Compose.
set -eu
umask 077

BACKUP_DIR="${BACKUP_DIR:-/backups}"
STAMP=$(date -u +%Y%m%d_%H%M%S)
mkdir -p "$BACKUP_DIR"
work=$(mktemp -d "$BACKUP_DIR/.ziaida-backup.XXXXXX")
trap 'rm -f "$work/snapshot.db" "$work/snapshot.db.gz"; rmdir "$work"' 0
trap 'exit 1' HUP INT TERM

# SQLite en mode WAL : copier seulement le .db peut perdre des écritures.
# Le fichier intermédiaire permet de contrôler séparément les erreurs Docker et gzip.
docker compose exec -T app node - > "$work/snapshot.db" <<'NODE'
const { createReadStream } = require('node:fs');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pipeline } = require('node:stream/promises');
const Database = require('better-sqlite3');

async function snapshot() {
  if (process.env.MONGODB_URI) {
    throw new Error('SQLite uniquement ; utiliser une sauvegarde MongoDB.');
  }
  const dir = await mkdtemp(join(tmpdir(), 'ziaida-sqlite-'));
  let db;
  try {
    const target = join(dir, 'snapshot.db');
    db = new Database('/app/data/ziada-palace.db', { fileMustExist: true });
    await db.backup(target);
    db.close();
    db = new Database(target, { readonly: true, fileMustExist: true });
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') {
      throw new Error('Intégrité de la sauvegarde SQLite invalide.');
    }
    db.close();
    db = null;
    await pipeline(createReadStream(target), process.stdout);
  } finally {
    try {
      if (db?.open) db.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

snapshot().catch(err => {
  console.error('Sauvegarde SQLite :', err.message);
  process.exitCode = 1;
});
NODE

test -s "$work/snapshot.db"
gzip -c "$work/snapshot.db" > "$work/snapshot.db.gz"
gzip -t "$work/snapshot.db.gz"
target="$BACKUP_DIR/ziada-palace_$STAMP.db.gz"
mv "$work/snapshot.db.gz" "$target"

# La rotation n'intervient qu'après la publication d'une sauvegarde vérifiée.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'ziada-palace_*.db.gz' -mtime +30 -delete
printf 'Sauvegarde créée : %s\n' "$target"
