# 3-bosqich hisoboti — Backend va API

## Stack
Node.js 22 + TypeScript (strict), Fastify 4, pg 8 (to'g'ridan-to'g'ri SQL, ORM yo'q), zod validatsiya, node:test integratsiya testlari.

## Nima yaratildi (backend/src)
- telegram.ts: initData imzosi (HMAC, WebAppData), auth_date eskirishi, timingSafeEqual.
- auth.ts: /auth/telegram → sessiya tokeni (faqat sha256 xeshi bazada); har so'rovda sessiya muddati, akkaunt holati va favqulodda bloklash tekshiriladi.
- policy.ts: rol + individual grant + scope (global/company/store/region). Super Admin bayrog'i ustun.
- db.ts: withActor — har tranzaksiyada app.actor_id, shunda audit va SA triggerlari aktorni biladi.
- audit.ts: aktor klientdan emas, tranzaksiya kontekstidan olinadi.
- passwords.ts: do'kon paroli scrypt bilan xeshlanadi; 15 daqiqada 5 xato → 429.
- services.ts: firma yaratish/tasdiqlash, do'kon yaratish/tasdiqlash, yordamchi qo'shish (FOR UPDATE qulfi), obuna faollashtirish, mijoz katalogi (barcha §41 qoidalari SQL'da).
- app.ts: route'lar (quyida).
- migrate.ts / migrate-cli.ts: migratsiyalar tartib bilan, schema_migrations jadvali bilan.
- db/migrations/004_backend_sessions.sql: sessions.token_hash.

## Route'lar
| Metod | Yo'l | Kim | Vazifa |
|---|---|---|---|
| POST | /auth/telegram | hamma | initData → token |
| GET | /me | login | joriy foydalanuvchi |
| POST | /companies | login | firma yaratish (pending) |
| POST | /admin/companies/:id/approve | SA | firma tasdiqlash |
| POST | /companies/:id/stores | store.manage | do'kon yaratish (pending) |
| POST | /admin/stores/:id/approve | SA | do'kon tasdiqlash |
| POST | /admin/companies/:id/subscription | SA | obuna + to'lov yozuvi |
| POST | /admin/companies/:id/regions | SA | firma viloyat ruxsati |
| POST | /admin/products | SA | katalog mahsuloti (yashirin) |
| POST | /admin/products/:id/activate | SA | mahsulotni faollashtirish |
| POST | /admin/company-products | SA | mahsulotni firmaga biriktirish (tasdiq) |
| POST | /companies/:id/products/:pid/visibility | product.visibility.manage | firma ko'rinishi (faqat SA tasdiqlagan) |
| POST | /admin/super-admin-blocks | SA | taqiq qo'yish |
| DELETE | /admin/super-admin-blocks/:id | SA | taqiqni bekor qilish |
| PUT | /stores/:id/passwords/:kind | private: store_password.manage, public: SA | do'kon paroli |
| POST | /companies/:id/staff | staff.manage | yordamchi qo'shish (limit bilan) |
| POST | /stores/:id/catalog | login + do'kon ochiq paroli | mijoz katalogi |
| GET | /admin/audit/verify | SA | audit zanjiri tekshiruvi |

## Qanday test qilindi
Haqiqiy PostgreSQL 16, savdo_test bazasi (TEST_DATABASE_URL nomida "test" bo'lishi shart, aks holda testlar ishlamaydi). 20 ta integratsiya testi. Uch marta ketma-ket ishga tushirildi.

Testlar qamrovi:
- initData: to'g'ri imzo, noto'g'ri imzo, eskirgan vaqt, tokensiz so'rov
- firma pending, egasi o'zini tasdiqlay olmaydi, SA tasdiqlaydi
- obunasiz yordamchi rad etiladi; parallel 5 so'rovdan aynan 2 tasi o'tadi (FOR UPDATE ishlashini isbotlaydi); 3-yordamchi rad
- egasi ochiq parolni qo'ya olmaydi; maxfiy parolni do'kon egasi qo'yadi; 5 xatodan keyin 429
- mahsulot SA tasdiqlamaguncha va hudud ruxsatsiz ko'rinmaydi; hudud ochilgach ko'rinadi; SA taqiqi ruxsatdan ustun; taqiq bekor qilinsa qaytadi
- oddiy foydalanuvchi SA endpoint'ga kira olmaydi; audit zanjiri buzilmagan

## Tayyor emas yoki ochiq
- Telegram bot (4-bosqich) yo'q. Bot faqat shu API'ni chaqiradi.
- Mahsulot CRUD (tahrirlash, o'chirish, rasm), kategoriya route'lari yo'q. Keyingi bosqichda.
- Narx ko'rsatish katalogda yo'q (prices jadvali bor, route yo'q).
- Obuna to'lovi: hozir admin qo'lda tasdiqlaydi (provider='manual'). To'lov provayderi FILL (§25).
- Telegram/email ogohlantirish yuborish: worker (4-bosqich). Hozir security_alerts jadvaliga yoziladi.
- Super Admin mustaqil kirishi (parol + TOTP): sxema bor, route yo'q. Hozir faqat Telegram initData. Bu §4/§12 talabiga to'liq javob bermaydi, keyingi bosqichda qo'shiladi.
- Trusted device, login_attempts: jadval bor, logika yo'q.
- Viloyat ostidagi tuman (district) ruxsatlari: sxemada, route va katalogda yo'q.
- Rate limit faqat do'kon paroli uchun. Umumiy API rate limit yo'q.
- Bootstrap: birinchi SA qo'lda (trigger o'chirib) — test shuni qiladi.
