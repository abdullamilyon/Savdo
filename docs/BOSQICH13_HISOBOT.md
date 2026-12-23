# 13-bosqich hisoboti — Lokatsiya, xarita va Super Admin xabarlari

Manba: yakuniy audit §27 (lokatsiya va xarita), §28 (Super Admin xabar yuborish tizimi), §9 (yordamchilar: message.send), §46 talablari.

## Nima qo'shildi

### Ma'lumotlar bazasi (migratsiya 011)
- `companies`: aloqa telefoni, manzil, lokatsiya (lat/lng).
- `stores`: aloqa telefoni, manzil, do'kon turi (oziq-ovqat, kiyim-kechak, qurilish, boshqa).
- `broadcasts`: xabar (tur, sarlavha, matn ≤3500, rasm https), qabul qiluvchilar turi va tafsiloti, soni, holat (draft, sending, done).
- `broadcast_recipients`: har qabul qiluvchi uchun holat (queued, sent, failed), xato, tasdiqlash xeshi, yuborilgan va o'qilgan vaqt.

### Lokatsiya va aloqa (§27)
- Firma lokatsiyasi: `PUT /companies/:id/location` (firma boshqaruvchisi). Do'kon lokatsiyasi mavjud (6-bosqich).
- Do'kon aloqa va turi: `PUT /stores/:id/contact`.
- Xaridordan lokatsiya so'ralmaydi (majburiy emas).

### Xarita va ro'yxat (§27)
- `GET /admin/map`: firma va do'konlar, filtrlar bilan: tur (firma/do'kon), viloyat, tuman, firma, do'kon, holat (faol/bloklangan/...), do'kon turi, nom bo'yicha qidiruv. Har element: nom, holat, telefon, manzil, lokatsiya bayrog'i, koordinatalar, xizmat hududi tumanlari.
- Miniapp: filtrlangan ro'yxat, lokatsiyasi bor elementlar uchun OpenStreetMap havolasi.

### Xabar yuborish (§28)
- Qabul qiluvchilar: barcha foydalanuvchilar, barcha firmalar (egalari), barcha do'konchilar (egalari), tanlangan firmalar, tanlangan do'konlar, Telegram ID lar bo'yicha alohida foydalanuvchilar, Super Admin yordamchilari. Takrorlar olib tashlanadi.
- Xabar turlari: oddiy matn, rasmli (sendPhoto, izoh 1024 belgi), muhim e'lon, aksiya, texnik ogohlantirish (sarlavhalar bilan).
- Oldindan ko'rsatish: `POST /admin/broadcasts/preview` — qabul qiluvchilar soni.
- **Yuborish faqat tasdiqlangan soni bilan**: `POST /admin/broadcasts/:id/send {confirmCount}`. Soni mos kelmasa — 409. Ikki marta yuborilmaydi.
- Yuborish fonda: worker har partiyada (25 ta, ~16 xabar/s, Telegram chegarasi 30/s ostida). 403 (bot bloklangan) → failed; 429 → to'xtaydi, qatorlar navbatda qoladi; tarmoq xatosi → failed.
- Tarix: `GET /admin/broadcasts` — soni, yuborilgan, xato, tasdiqlagan.
- Ruxsat: Super Admin (MFA bilan) yoki `message.send` ruxsatli yordamchi. Boshqalar 403.
- Worker: `BROADCAST_BOT_TOKEN` va `PUBLIC_API_URL` bo'lsa server bilan birga ishga tushadi.

### "O'qildi" haqida
Telegram bot uchun o'qilganlikni kuzatmaydi. Shuning uchun har xabarda "Tasdiqlayman ✓" tugmasi bor (https havola). Tugma bosilganda `read_at` belgilanadi. Hisobotda "tasdiqlagan" deb ko'rsatiladi, "o'qigan" emas.

## Qanday test qilindi
- Backend: 218/218. Yangi suite 15/15: firma lokatsiyasini faqat boshqaruvchi belgilaydi, noto'g'ri koordinata rad; do'kon turi tekshiriladi; xarita faqat SA uchun; barcha firma/do'konlar lokatsiya bayrog'i bilan; tuman, tur va holat filtrlari; qabul qiluvchilar soni DB bilan mos; oddiy foydalanuvchi va message.send siz yordamchi rad; message.send li yordamchi yarata oladi; rasmli xabar uchun https URL; soni tasdiqlanmasa yuborilmaydi, ikki marta yuborilmaydi; partiyada 403 → failed, qolganlar sent, xabar 'done'; 429 — navbat saqlanadi, keyin yuboriladi; tasdiqlash tugmasi → read_at; noto'g'ri token 404.
- Miniapp: 41/41.

## Ochiq yoki chegaralangan (aniq)
- **Xarita interaktiv emas.** Ro'yxat va koordinatalar bor; xarita qatlami (tayl, marker) uchun xarita kutubxonasi kerak. Bu bajarilmagan qism.
- **"O'qildi" — tasdiqlash tugmasi bosilishi**, haqiqiy o'qilganlik emas. Telegram bu ma'lumotni bot uchun bermaydi.
- **Firma va do'kon telefon/lokatsiyasini UI dan belgilash**: do'kon lokatsiyasi va aloqa API orqali, firma lokatsiyasi uchun miniapp ekrani yo'q.
- **Katta auditoriya**: qabul qiluvchilar bitta tranzaksiyada yoziladi. Yuz minglab foydalanuvchida bu sekin bo'ladi: partiyali yozish kerak.
- **Tasdiqsiz qoralama**: soni o'zgarib qolsa, qoralama "draft" holatida tarixda qoladi (yuborilmaydi).
- **Rasm URL Telegram tomonidan ochilishi kerak** (ochiq https). Yuklangan fayl (obyekt saqlash) hali yo'q.
- **Yordamchi xabar yuborishi** API orqali ishlaydi (Telegram sessiyasi bilan). Miniappdagi admin panel faqat Super Admin tokeni bilan ishlaydi.
- **Obunadan chiqish mexanizmi yo'q.** Spec talab qilmagan, lekin Telegram qoidalari va foydalanuvchi ishonchi uchun kerak bo'lishi mumkin.
- **Brauzer va Telegram ichida qo'lda sinov** qilinmagan.

## Qo'shimcha: tugmalar joylashuvi

Miniappdagi barcha tugmalarning ekran, bo'lim va joylashuvi `docs/TUGMALAR_JOYLASHUVI.md` faylida. manba: `miniapp/index.html` va `miniapp/src/app.js`. kod o'zgarmagan, faqat hujjat qo'shilgan.
