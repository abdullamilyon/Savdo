#!/usr/bin/env bash
# Zaxiradan tiklash. XAVFLI: mavjud bazani ALMASHTIRADI. Faqat yangi yoki bo'sh bazaga, tasdiq bilan.
# Ishlatish: ./restore.sh /var/backups/savdo/savdo-XXXX.dump
set -euo pipefail
dump="${1:?zaxira fayli kerak}"
: "${PGHOST:=postgres}" "${PGUSER:=savdo}" "${PGDATABASE:=savdo}"
: "${PGPASSWORD:?PGPASSWORD env kerak}"
pg_restore --list "$dump" >/dev/null   # buzilgan fayl bo'lsa shu yerda to'xtaydi
echo "DIQQAT: '$PGDATABASE' bazasi $PGHOST da ALMASHTIRILADI."
read -r -p "Davom etish uchun 'TIKLASH' deb yozing: " ans
[ "$ans" = "TIKLASH" ] || { echo "bekor qilindi"; exit 1; }
pg_restore --clean --if-exists --no-owner -h "$PGHOST" -U "$PGUSER" -d "$PGDATABASE" "$dump"
echo "tiklandi. Migratsiyalarni tekshiring: node dist/migrate-cli.js (yangi migratsiya bo'lmasa 'yangi migratsiya yo'q')"
