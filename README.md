# Bosqich 1 — arxitektura va karkas

Ichida:
- docs/ARXITEKTURA.md — to'liq arxitektura, qarorlar, bosqichlar xaritasi, // FILL ro'yxati
- db/migrations/001_init.sql — asosiy jadvallar, audit append-only trigger, emergency_lock
- infra/ — lokal docker-compose (postgres, redis, minio) va .env namunasi
- backend/, bot/, miniapp/ — bo'sh karkas, keyingi bosqichlar uchun

Qabul qilish (sinov):
  cd infra && cp .env.example .env   # qiymatlarni to'ldiring
  docker compose --env-file .env up -d
  docker compose exec postgres psql -U savdo -d savdo -f /docker-entrypoint-initdb.d/001_init.sql

Ochiq nuqtalar: ARXITEKTURA.md §8. Hozircha SQL faqat yaratilgan, real bazada sinalmagan — buni sinash keyingi qadam.


## 3-bosqich: backend (qo'shildi)
- backend/ — Fastify API, testlar. Batafsil: docs/BOSQICH3_HISOBOT.md
- db/migrations/004_backend_sessions.sql — sessiya tokeni xeshi

Ishga tushirish (lokal):
  cd backend && npm install
  export DATABASE_URL=postgres://...    # migratsiya uchun: npm run migrate
  export TELEGRAM_BOT_TOKEN=...         # serverda, git ga emas
  npm run migrate && npm start

Testlar (alohida baza, nomida "test" bo'lishi shart — sxema tozalanadi):
  createdb savdo_test
  TEST_DATABASE_URL=postgres://.../savdo_test npm test

## 4-bosqich: Super Admin kabineti (qo'shildi)
- Hisobot: docs/BOSQICH4_HISOBOT.md
- Super Admin mustaqil kiradi: parol + TOTP. Telegram sessiya SA amallariga yetmaydi.
- Bir martalik sozlash: SA_PASSWORD='...' npm run sa:setup -- <telegram_id>  (backend papkasidan)
- TOTP_ENC_KEY (32 bayt base64) majburiy — shifrlash kaliti, git ga qo'shilmasin.
- Testlar: TEST_DATABASE_URL=... npm test (ketma-ket ishlaydi).
- Ochiq: UI ekranlar, alert yetkazish, backup route'lar, CRM panel (hisobotga qarang).

- bot/: Telegram webhook (3-bosqich, testlar 8/8).
- miniapp/: Mini App (3-bosqich, testlar 9/9). window.SAVDO_API ni sozlang.
- Backend CORS: CORS_ORIGINS=https://miniapp-domen

- Firma egasi kabineti (5-bosqich): backend company-cabinet.ts, testlar 71/71 jami. Hisobot: docs/BOSQICH5_HISOBOT.md
- miniapp: firma ekranlari, testlar 14/14.
- Do'kon egasi kabineti (6-bosqich): backend store-cabinet.ts, testlar 92/92 jami. Hisobot: docs/BOSQICH6_HISOBOT.md
- miniapp do'kon ekranlari, testlar 17/17.
- Menejer va xodimlar kabineti (7-bosqich): staff-cabinet.ts, testlar 109/109 jami. Hisobot: docs/BOSQICH7_HISOBOT.md
- miniapp: ish joylarim, huquq berish, testlar 19/19.
- Iste'molchi interfeysi (8-bosqich): catalog.ts, admin-catalog.ts, migratsiya 006, testlar 130/130 jami. Hisobot: docs/BOSQICH8_HISOBOT.md
- miniapp: dark mode do'kon interfeysi, testlar 24/24.
- Mahsulot va ombor (9-bosqich): inventory.ts, migratsiya 007, testlar 146/146 jami. Hisobot: docs/BOSQICH9_HISOBOT.md
- miniapp: ombor boshqaruvi, testlar 26/26.
- Savat va buyurtma (10-bosqich): cart.ts, migratsiya 008, testlar 163/163 jami. Hisobot: docs/BOSQICH10_HISOBOT.md
- miniapp: savat, checkout, buyurtmalarim, testlar 30/30.
- To'lov va moliya (11-bosqich): payments.ts, migratsiya 009, testlar 185/185 jami. Hisobot: docs/BOSQICH11_HISOBOT.md
- miniapp: to'lov oynasi, qaytarish, onlayn to'lash tugmasi, testlar 33/33.
- Yetkazib berish (12-bosqich): delivery.ts, migratsiya 010, testlar 203/203 jami. Hisobot: docs/BOSQICH12_HISOBOT.md
- miniapp: yetkazish shartlari, yetkazishlar, savatda yetkazish tanlovi, testlar 37/37.
- Lokatsiya, xarita va xabarlar (13-bosqich): map.ts, broadcast.ts, migratsiya 011, testlar 218/218 jami. Hisobot: docs/BOSQICH13_HISOBOT.md
- miniapp: xarita ro'yxati, xabar yuborish (tasdiqlash bilan), testlar 41/41.
- Xabar worker'i: BROADCAST_BOT_TOKEN va PUBLIC_API_URL kerak.

Mavjud loyihamni to‘liq tahlil qiling va barcha funksiyalar, sahifalar, menyular, tugmalar, ma'lumotlar hamda boshqaruv elementlarini o‘z vazifasiga mos eng to‘g‘ri joylarga joylashtiring.

Har bir funksiyaning qayerda turishi, qaysi sahifadan ochilishi va qanday ishlashini loyiha mantiqiga qarab mustaqil aniqlang.

Iste'molchi va do‘konchi — bitta asosiy ilova interfeysida.
Firma yordamchilari — alohida ish kabinetida.
Super Admin — alohida to‘liq boshqaruv panelida.
Hech qanday funksiya joysiz qolmasin, menyular chalkash bo‘lmasin va bir xil funksiyalar takrorlanmasin. Barcha sahifalar o‘zaro mantiqiy bog‘langan, qulay va professional UI/UX asosida joylashtirilsin.