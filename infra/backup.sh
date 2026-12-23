#!/usr/bin/env bash
# PostgreSQL zaxira nusxasi: pg_dump (custom format), gzip emas — pg_restore uchun. Eski nusxalar RETENTION_DAYS dan keyin o'chiriladi.
# Ishlatish: BACKUP_DIR=/var/backups/savdo ./backup.sh   (docker ichida: docker compose exec -T postgres ...)
set -euo pipefail
: "${PGHOST:=postgres}" "${PGUSER:=savdo}" "${PGDATABASE:=savdo}" "${BACKUP_DIR:?FILL: BACKUP_DIR}" "${RETENTION_DAYS:=14}"
: "${PGPASSWORD:?PGPASSWORD env kerak (serverda, git ga emas)}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/savdo-$stamp.dump"
pg_dump --format=custom --no-owner --file="$out" "$PGDATABASE" -h "$PGHOST" -U "$PGUSER"
chmod 600 "$out"
# tekshiruv: fayl pg_restore orqali o'qiladi
pg_restore --list "$out" >/dev/null
find "$BACKUP_DIR" -name 'savdo-*.dump' -mtime +"$RETENTION_DAYS" -delete
echo "zaxira tayyor: $out"
