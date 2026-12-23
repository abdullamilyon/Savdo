# Loyiha holati (tekshirilgan raqamlar)

## Testlar (bu muhitda, real PostgreSQL 16 bilan)
| Qism | Natija | Izoh |
|---|---|---|
| backend | 480/480 | typecheck 0 xato, npm audit --omit=dev: 0 |
| bot | 8/8 | typecheck 0 xato, npm audit --omit=dev: 0 |
| cabinet | nav 15/15, pages 11/11 | jsdom bilan |
| miniapp | 41/41 | |

## Tekshirilmagan (bu muhitda imkonsiz)
- Docker image'lar qurilmagan (docker yo'q); compose faqat YAML/regressiya testi bilan.
- Caddy ishga tushirilmagan (binary yo'q); Caddyfile sintaksisi tekshirilmagan.
- Haqiqiy Telegram ichida Mini App va webhook; brauzerda cabinet.
- To'lov provayderi (sandbox) bilan end-to-end; CRM vendor (sandbox) bilan.

## Tashqi ma'lumot kutilmoqda
1. To'lov provayderi: webhook ts/nonce protokolini haqiqiy hujjat bilan solishtirish.
2. CRM adapterlari (bitrix24, amoCRM, va boshqalar): endpoint, auth, maydonlar. hozir hammasi NOT_SUPPORTED.
3. Deploy: domenlar, server IP, Telegram bot tokeni.
4. Miniapp: window.SAVDO_API (index.html) haqiqiy API domeniga o'zgartirilishi kerak.

## Ma'lum cheklovlar
- IP cheklovi (rate limit) jarayon ichida: ko'p backend nusxasi uchun Redis kerak.
- Birinchi Super Admin: kodda belgilash yo'q, DB da qo'lda (DEPLOY.md 5-band).
- CRM worker: vendor tasdiqlanmaguncha `crm` profilini yoqmang.
- xlsx eksport: zavisimliksiz yozuvchi, Excel bilan haqiqiy ochilishi qo'lda tekshirilmagan.
