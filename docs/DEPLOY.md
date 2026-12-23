# Deploy runbook (audit §38)

## 0. Talablar (FILL: serverni siz tanlaysiz)
- Linux server, Docker + Docker Compose v2, portlar 80 va 443 ochiq.
- FILL: server IP manzili.
- FILL: ikki domen, DNS A yozuvlari shu IP ga:
  - `DOMAIN` — Mini App va kabinet (masalan `app.example.uz`)
  - `API_DOMAIN` — API va Telegram webhook (masalan `api.example.uz`)
- FILL: Telegram bot tokeni (BotFather), webhook sirli so'z (`WEBHOOK_SECRET`).
- FILL: zaxira nusxa papkasi (`/var/backups/savdo`) va disk hajmi.
- FILL: birinchi Super Admin ning Telegram ID si.

## 1. Sozlash
```
git clone <repo> savdo && cd savdo/infra
cp .env.example .env          # qiymatlarni to'ldiring; .env git ga qo'shilmasin
openssl rand -base64 32       # TOTP_ENC_KEY uchun (32 bayt)
chmod 600 .env
```
`.env` da majburiy: `POSTGRES_PASSWORD`, `TELEGRAM_BOT_TOKEN`, `WEBHOOK_SECRET`, `TOTP_ENC_KEY`, `DOMAIN`, `API_DOMAIN`, `CORS_ORIGINS=https://<DOMAIN>`, `MINIAPP_URL=https://<DOMAIN>`.

## 2. Mini App va kabinet API manzili
`miniapp/index.html` dagi `window.SAVDO_API` hozir `https://api.example.uz` (namuna). Uni haqiqiy `https://<API_DOMAIN>` ga o'zgartiring va commit qiling. Kabinet (`cabinet/index.html`) uchun ham xuddi shu tekshiring.

## 3. Ishga tushirish
```
docker compose -f docker-compose.prod.yml --env-file .env up -d --build
docker compose -f docker-compose.prod.yml logs migrate     # "qo'llandi: ..." yoki "yangi migratsiya yo'q"
curl -fsS https://<API_DOMAIN>/healthz                     # {"ok":true}
```
`migrate` servisi `api` dan oldin bir marta ishlaydi (schema_migrations jadvali orqali, qayta qo'llanmaydi).

## 4. Telegram webhook
```
curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<API_DOMAIN>/telegram/webhook&secret_token=<WEBHOOK_SECRET>"
```
Tekshirish: `getWebhookInfo` da `url` to'g'ri va `last_error_message` bo'sh.

## 5. Birinchi Super Admin
1. Super Admin bo'ladigan odam botga `/start` yozadi (users jadvaliga tushadi).
2. FILL: uni Super Admin qilish. Hozir bu qadam kodda yo'q; DB da qo'lda: `UPDATE users SET is_super_admin = true WHERE telegram_id = <ID>;` (faqat bir marta, ishonchli operator tomonidan).
3. Parol va TOTP:
```
docker compose -f docker-compose.prod.yml exec -e SA_PASSWORD='<kamida 12 belgi>' api node dist/sa-setup.js <TELEGRAM_ID>
```
TOTP URI ekranda bir marta chiqadi — authenticator ilovaga darhol qo'shing.

## 6. Zaxira nusxa (kunlik)
Postgres tashqariga ochiq emas, shuning uchun pg_dump konteyner ichida:
```
mkdir -p /var/backups/savdo && chmod 700 /var/backups/savdo
docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -Fc -U savdo savdo > /var/backups/savdo/savdo-$(date -u +%Y%m%dT%H%M%SZ).dump
```
Cron (kuniga 03:00): yuqoridagi buyruqni `crontab -e` ga qo'shing. `infra/backup.sh` — host tarmog'idan (PGHOST) ishlaydigan variant; prod da Postgres portsiz, shuning uchun u mos emas.

Tekshirish (har nusxadan keyin):
```
docker compose -f docker-compose.prod.yml exec -T postgres pg_restore --list < /var/backups/savdo/<fayl>.dump > /dev/null && echo ok
```

## 7. Tiklash (XAVFLI: bazani almashtiradi)
```
docker compose -f docker-compose.prod.yml stop api bot
docker compose -f docker-compose.prod.yml exec -T postgres pg_restore --clean --if-exists -U savdo -d savdo < /var/backups/savdo/<fayl>.dump
docker compose -f docker-compose.prod.yml up -d api bot
curl -fsS https://<API_DOMAIN>/healthz
```

## 8. Yangilash
```
git pull && cd infra
docker compose -f docker-compose.prod.yml --env-file .env up -d --build
```
Yangi migratsiya bo'lsa `migrate` servisi avtomatik qo'llaydi. Yangilashdan oldin zaxira oling (6-band).

## 9. Orqaga qaytarish (rollback)
Kod: oldingi commit ga `git checkout <commit>` va 3-band. Ma'lumot: agar yangi migratsiya qo'llangan bo'lsa, 7-band (oldingi nusxa bilan). Migratsiyalar orqaga qaytmaydi: tiklash faqat nusxa orqali.

## Tekshirilmagan / ochiq
- Caddy konfiguratsiyasi (`infra/Caddyfile`) bu muhitda ishga tushirilmagan (caddy binary yo'q). Birinchi deployda `docker compose ... logs caddy` va `curl -I https://<DOMAIN>` bilan tekshiring.
- Docker image lari bu muhitda qurilmagan (docker yo'q). Kompilyatsiya `npm run build` (backend, bot) orqali tekshirilgan.
- Haqiqiy Telegram ichida Mini App va webhook sinovi qilinmagan.
- Monitoring va xato yig'ish (Sentry va h.k.) yo'q. Minimal: `docker compose logs` va `/healthz` tashqi tekshiruvi (uptime monitor).
- Maxfiy kalitlarni boshqarish: `.env` faylda. Secret store (Vault va h.k.) yo'q.
- CRM ishchisi o'chiq (`CRM_WORKER=0`), vendor adapterlari tasdiqlanmagan.
- Zaxira nusxa cron ishga tushishi va tiklash mashqi haqiqatda sinalmagan.
