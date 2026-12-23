# Qarorlar va deploy (yangi funksiyalar: 017–023)

## 1. Qabul qilingan qarorlar (joriy kod shularga mos)

| Mavzu | Qaror | Asos |
|---|---|---|
| Ochiq parol Telegram'ga | Yuborilmaydi. Matnda parol bo'lmaydi (testlangan). | Foydalanuvchi qarori |
| Ustama | Iste'molchi narxi = baza × (100 + ustama) / 100; standart 20%; super admin o'zgartiradi | Spec §3 |
| Do'kon qo'lda narxi | Ustama va chegirmadan ustun; ustama o'zgarganda o'zgarmaydi | Spec §5 |
| Foizli kiritish | Do'konchi baza narx ustiga foiz kiritishi mumkin (percent) | Spec §5 |
| Ikki parol | Super admin yaratadi va do'konchiga beradi; iste'molchi paroli bilan narxlar ko'rinadi | Foydalanuvchi qarori; §13.2 (publik parolni faqat SA o'rnatadi) |
| Firma/do'kon yaratish | Asosiy yo'l — super admin. Chekbox (`company.create`, `store.create`) bilan ruxsat berilsa, yaratilgan narsa `pending` bo'ladi | Foydalanuvchi qarori |
| Firma mahsuloti | Firma yaratadi (`product.create`), super admin tasdiqlaguncha ko'rinmaydi. Tasdiqlanganini faqat super admin o'chiradi | Foydalanuvchi qarori |
| Iste'molchi ro'yxatdan o'tishi | Yo'q. Kirish → do'kon → parol → mahsulotlar | Foydalanuvchi qarori |
| Kategoriyalar | Xodim: hammasi; mijoz: `customer.category.view` bo'lsa | Xavfsizlik |

## 2. Deploy oldidan tekshiruv

1. Muhit o'zgaruvchilari: `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `SESSION_TTL_HOURS`, `INITDATA_MAX_AGE_SEC`, `TRUST_PROXY` (Caddy orqasida bo'lsa `true`), `PORT`, `MIGRATIONS_DIR` (ixtiyoriy).
2. Migratsiyalar: `npm run migrate` (backend). 017–023 tartib bilan qo'llanadi. Qayta ishga tushirish xavfsiz (ta'sir qilmaydi).
3. Birinchi super admin: `npm run sa:setup`.
4. Server `notifications: 'on'` bilan ishga tushadi. Navbat har 30 soniyada yuboriladi.
5. Bot tokeni va serverdan `api.telegram.org` ga chiqish ishlashini tekshiring.

## 3. Ishlatilmagan / qo'lda tekshirilmagan

- Brauzerda vizual tekshiruv (barcha rol ekranlari) — avtomatik muhitda bajarilmagan.
- Mini ilova Telegram ichida (parol, katalog, kategoriya filtri).
- Telegram'ga haqiqiy yuborish — testlar stub bilan.
- Production ma'lumotida migratsiya — test bazada (016 + jonli ma'lumot → 023) tekshirilgan, `migration_upgrade` testi.

## 4. Ma'lum cheklovlar

- `company.create` uchun firma tomonida alohida UI bor (`co-create`), lekin bu funksiya faqat ruxsat bor foydalanuvchiga ko'rinadi.
- Rasm yuklash fayl orqali emas, faqat https URL bilan.
