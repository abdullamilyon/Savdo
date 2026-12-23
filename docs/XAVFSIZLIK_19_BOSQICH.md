# 19-bosqich (audit §19): xavfsizlik va avto-testlar

## Qilingan
- **Zaiflik tuzatildi (npm audit):** backend va bot da fastify 4 -> 5.12.10, zod 3 -> 4.6.7. `npm audit --omit=dev`: backend 0, bot 0 (ilgari: fastify va zod high, find-my-way high).
  - Backend: 306 -> 429 test hammasi o'tdi (o'zgarish kodga tegmadi).
  - Bot: 8/8.
- **xlsx zaifligi yo'q qilindi:** xlsx (SheetJS) va exceljs olib tashlandi. o'rniga zavisimliksiz xlsx yozuvchi (`backend/src/xlsx-writer.ts`, faqat node:zlib). `npm audit` da xlsx ham, exceljs ham yo'q.
- **IP bo'yicha cheklov (§4):** `rate-limit.ts` (oynali). limitlar: `/auth/telegram` 120/min, `/admin/auth/password` va `/admin/auth/totp` 30/min (umumiy SA limiti). 429 + retry-after.
- **trustProxy:** `TRUST_PROXY=1` bo'lsa haqiqiy IP X-Forwarded-For dan. prod compose va .env.example da 1 qilingan (Caddy orqasida).
- **Matritsa testi:** policy-map dagi har `sa` / `admin_perm` / `perm` route ga oddiy mijoz so'rovi — 2xx yoki 5xx bo'lmasligi tekshiriladi (120 ta route). SA tokensiz sa-only route lar ham.
- Mavjud himoya tasdiqlandi (o'zgarmadi): SA parol — akkaunt darajasida qulf (login_attempts, locked_until), TOTP, sessiyalar.

## Testlar
- security_matrix.test.ts: 121/121.
- backend jami: 429/429 (real PostgreSQL 16). typecheck 0 xato.

## Ochiq / bilib qo'ying
- **Ko'p nusxa:** IP cheklovi jarayon ichida. bir nechta backend nusxasi bo'lsa Redis kerak (compose da redis bor, lekin ulanmagan).
- **Telegram initData:** Telegram imzosi bilan himoyalangan, brute-force bu yerda amaliy emas; limit faqat flood uchun.
- **Matritsa to'liq emas:** faqat "ruxsatsiz mijoz 2xx/5xx olmaydi". ruxsatli foydalanuvchi uchun ruxsat/rad (scope: boshqa firma ma'lumoti) to'liq tekshirilmagan. Bu alohida — tenant izolyatsiya matritsasi.
- **Security headers:** Caddy da HSTS, nosniff, referrer bor. CSP yo'q (miniapp/cabinet inline skriptlar bilan murakkab).
- **Tashqi pen-test yo'q.** avto-testlar ichki; mustaqil audit kerak.
- **Maxfiy kalit boshqaruvi:** .env fayl. Secret store yo'q.
