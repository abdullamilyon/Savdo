# 4-bosqich hisoboti — Super Admin kabineti

Manba: yakuniy audit §37 (ZIP bosqichi 4 = Super Admin kabineti, §2 — 6).
Eslatma: 3-bosqich hisobotida "4-bosqich = Telegram bot" deb yozilgan. §37 raqamlashi asos qilib olindi. Bot 4-bosqich emas — keyingi bosqichlarga rejalashtirilsin (§46.10 ziddiyatni bartaraf etish).

## Nima qo'shildi

- `db/migrations/005_super_admin_cabinet.sql`: `sa_login_challenges` (parol → TOTP oralig'i), `users.totp_last_step` (replay himoyasi), `super_admin_helpers` va `super_admin_helper_permissions` (§9, 10 ta ruxsat CHECK bilan), yordamchi Super Admin bo'la olmasligi uchun trigger, `limits` sozlamasi.
- `backend/src/totp.ts`: RFC 6238 TOTP (SHA-1, 6 raqam, 30s, ±1 qadam), base32, tashqi kutubxonasiz.
- `backend/src/crypto.ts`: TOTP sirini AES-256-GCM bilan shifrlash (`TOTP_ENC_KEY`).
- `backend/src/sa-auth.ts`: mustaqil kirish. Parol → yangi qurilma tekshiruvi → TOTP → 4 soatlik MFA sessiya. Parol xatosi 5 marta → 15 daqiqa bloklash. Challenge token sessiya emas, hech qanday route'ni ochmaydi.
- `backend/src/admin-cabinet.ts`: xavfsizlik paneli holati, favqulodda bloklash, sessiyalar (bitta, barcha admin, foydalanuvchi bo'yicha), qurilmalar (tasdiqlash, bekor qilish), ogohlantirishlar (ko'rish, ack), audit ko'rinishi (cursor bilan), foydalanuvchi holati, rol berish/olib tashlash, firma va do'kon holati, limitlar, yordamchilar, statistika.
- `backend/src/policy.ts`: `requireSuperAdmin` endi MFA sessiyasini talab qiladi. Bu eski 3-bosqich SA route'larini ham qamrab oladi (approve, obuna, mahsulot, ochiq parol, audit verify). Telegram yagona kalit emas (§17).
- `backend/src/services.ts`: firma va do'kon limiti majburan tekshiriladi (`FOR UPDATE` / advisory lock bilan parallel yaratish limitni buzmaydi).
- `backend/src/sa-setup.ts`: bir martalik sozlash (`npm run sa:setup`). Parol muhit o'zgaruvchisida, TOTP URI bir marta ko'rsatiladi. Mavjud sozlama qayta yozilmaydi.

## Route'lar (yangi)

| Metod | Yo'l | Kim | Vazifa |
|---|---|---|---|
| POST | /admin/auth/password | hamma | SA parol (telegram_id + parol) → challenge |
| POST | /admin/auth/totp | challenge | TOTP → MFA sessiya |
| POST | /admin/auth/logout | login | sessiyani yopish |
| GET | /admin/security/status | SA+MFA | xavfsizlik paneli holati |
| POST | /admin/emergency-lock | SA+MFA | yoqish/o'chirish, sabab majburiy (≥5 belgi) |
| GET | /admin/sessions | SA+MFA | faol admin sessiyalar |
| POST | /admin/sessions/:id/revoke | SA+MFA | bitta sessiya |
| POST | /admin/sessions/revoke-admins | SA+MFA | joriydan tashqari barcha admin sessiyalar |
| POST | /admin/users/:id/sessions/revoke-all | SA+MFA | foydalanuvchi sessiyalari |
| GET | /admin/devices | SA+MFA | SA qurilmalari |
| POST | /admin/devices/:id/approve | SA+MFA | yangi qurilmani tasdiqlash |
| POST | /admin/devices/:id/revoke | SA+MFA | qurilma + uning sessiyalari |
| GET | /admin/alerts?open=1 | SA+MFA | ogohlantirishlar |
| POST | /admin/alerts/:id/ack | SA+MFA | ko'rildi |
| GET | /admin/audit?before=&limit= | SA+MFA | audit (faqat o'qish) |
| GET | /admin/users?q= | users.manage | qidiruv |
| POST | /admin/users/:id/status | users.manage | faol/bloklangan (sessiyalar bekor bo'ladi) |
| POST | /admin/users/:id/roles | users.manage | rol berish (super_admin yo'q) |
| DELETE | /admin/user-roles/:id | users.manage | rolni olib tashlash |
| GET | /admin/companies?status= | companies.view | ro'yxat |
| POST | /admin/companies/:id/status | companies.edit | active/blocked (pending — approve orqali) |
| POST | /admin/stores/:id/status | companies.edit | active/blocked |
| GET/PUT | /admin/limits | SA+MFA | firma va do'kon limitlari |
| GET | /admin/helpers | SA+MFA | yordamchilar va ruxsatlar |
| POST | /admin/helpers | SA+MFA | yordamchi qo'shish (ogohlantirish yoziladi) |
| PUT | /admin/helpers/:userId | SA+MFA | faollik va ruxsatlar |
| GET | /admin/stats | stats.view | statistika |

## Qanday test qilindi

Haqiqiy PostgreSQL 16. `npm test` — 45/45 (20 eski + 25 yangi), ketma-ket (`--test-concurrency=1`), ikki marta, toza sxemadan.

- Yangi fayl `test/sa_cabinet.test.ts`: Telegram-only SA kabinetga kirmaydi; challenge sessiya emas; noto'g'ri va replay TOTP rad; challenge bir marta; yangi qurilma bloklanadi → SA tasdiqlaydi; favqulodda bloklash (oddiy user 503, SA ishlaydi); sessiyalar bekor; foydalanuvchi bloklanganda sessiyalari o'ladi; SA o'zini bloklay olmaydi; `super_admin` roli API orqali berilmaydi; yordamchi SA bo'la olmaydi; yordamchi faqat berilgan ruxsatlarni ishlatadi; ruxsat o'chirilsa darhol to'xtaydi; pending firma status orqali tasdiqlanmaydi; do'kon va firma limiti; audit zanjiri buzilmagan; parol bruteforce 429.
- Migratsiya yangi bazada va mavjud 001–004 bazasida (haqiqiy ma'lumot bilan) ishladi: qatorlar saqlandi, limit sozlamasi qo'shildi.
- TOTP RFC 6238 test vektori (T=59 → 287082) bilan tekshirildi, va mustaqil Python HMAC implementatsiyasi bilan jonli kodda mos keldi.

## Qo'shimcha: bot (3-bosqich bo'shlig'i yopildi)

- `bot/`: Telegram webhook, /start → Mini App tugmasi. Testlar 8/8. Real Telegram ulanishi token bilan tekshirilmagan.
- `miniapp/`: mijoz katalogi (do'kon paroli) va SA kabineti (parol+TOTP). Testlar 9/9. Brauzerda va Telegram ichida qo'lda sinalmagan.
- Backend: CORS (CORS_ORIGINS ro'yxati). Testlar 47/47 (2 ta yangi).

## Hali tayyor emas yoki ochiq (aniq)

- SA kabinet UI: miniapp/ da xavfsizlik holati, ogohlantirishlar, sessiyalar, favqulodda bloklash, yordamchilar (qo'shish, ruxsatlar), limitlar, qurilma tasdiqlash, foydalanuvchi va firma holati bor. Brauzerda qo'lda sinalmagan.
- Ogohlantirishlar faqat `security_alerts` jadvaliga yoziladi. Telegram va email yetkazish worker'i yo'q (§11).
- Backup yaratish, tiklash va tekshirish route'lari yo'q (§35). Faqat backup holati ko'rsatiladi (`lastBackupAt`).
- CRM ulanishlari paneli yo'q (§8 oxirgi band).
- Qurilma aniqlash faqat User-Agent xeshi. Bu zaif: aniq qurilma kaliti (client-side device id yoki WebAuthn) kerak.
- Favqulodda bloklash SA'dan tashqari barcha sessiyalarni to'xtatadi, lekin bot worker va backend'dan tashqari servislar hali bu holatni tekshirmaydi.
- TOTP tiklash va qayta sozlash oqimi yo'q. Faqat `npm run sa:setup` bor. Akkaunt tiklash (§10 qadam 10–11) qo'lda.
- Helper'lar hozir faqat Telegram sessiya bilan kiradi (MFA yo'q). Bu qaror: yordamchilarga MFA talab qilinsinmi — kelishish kerak.
- Umumiy API rate limit yo'q (faqat do'kon paroli va SA parol).
- Test fixture'lari: `test/_sa.ts` yordamchisi — stage-3 `api.test.ts` endi SA'ni parol + TOTP bilan kiritadi.

## Ishga tushirish (qisqa)

    cd backend && npm install
    export DATABASE_URL=postgres://... TOTP_ENC_KEY=$(openssl rand -base64 32)
    npm run migrate
    SA_PASSWORD='kamida-12-belgi' npm run sa:setup -- <super_admin_telegram_id>
    npm start
