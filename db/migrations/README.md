# Migratsiyalar
- 001_init.sql — 1-bosqich skeleti. Har bir keyingi o'zgarish yangi fayl bilan (002_..., 003_...).
- Eski migratsiyalar tahrirlanmaydi. Tuzatish yangi fayl bo'ladi.
- Qo'llash: psql -f fayl, yoki migratsiya vositasi (tanlov — FILL).

## 005 — 4-bosqich: Super Admin kabineti
- sa_login_challenges, users.totp_last_step, super_admin_helpers, super_admin_helper_permissions, limits sozlamasi.
- Mavjud bazaga qo'llash xavfsiz: qatorlar o'chirilmaydi (tekshirilgan).

## 012 — 13-bosqich: rol arxitekturasi
- roles: name_uz/name_ru, is_system/is_active; tizim roli o'chmaydi (trigger). Yangi rollar: wholesaler, support, finance, warehouse, dispatcher, marketing.
- permissions: module/action; yangi kodlar (store.approve, store.assortment.*, ad.*, complaint.manage, warehouse.count, delivery.assign, ...).
- store_password_reveals: do'kon paroli bir marta ko'rsatiladi (72 soat), ochiq matn saqlanmaydi.
- store_assortment_requests: do'kon firma mahsulotini so'raydi, firma qaror qiladi.
- role_change_history: rol va ruxsat o'zgarishi tarixi (append-only).
- Mavjud jadvallar va ma'lumotlar o'zgarmaydi.

## 017 — narx tizimi: 20% ustama, do'kon narxi, narx tarixi
- companies.markup_percent (standart 20, 0..500). Iste'molchi narxi = baza * (100 + markup) / 100, saqlanmaydi, so'rovda hisoblanadi.
- store_price_overrides: do'kon qo'lda belgilagan iste'molchi narxi (ustama va chegirmadan ustun; ustama o'zgarganda o'zgarmaydi).
- price_change_history: baza narx, ustama, do'kon narxi o'zgarishi (kim, qachon, eski/yangi qiymat). Trigger bilan append-only.
- Mavjud jadvallar va ma'lumotlar o'zgarmaydi.

## 018 — Super Admin firma/do'kon ma'lumotlari
- companies.extra_info, stores.extra_info (qo'shimcha ma'lumot). phone/address 011 da bor.
- Firma va do'konni faqat Super Admin yaratadi/tahrirlaydi/o'chiradi (yumshoq o'chirish: status = deleted).
- Firma yaratishda mas'ul shaxs telegram id orqali topiladi (botda ro'yxatdan o'tgan, faol bo'lishi shart).
- active yo'q bo'lsa — pending (tasdiqlash oqimi), true — faol, false — nofaol (blocked).
