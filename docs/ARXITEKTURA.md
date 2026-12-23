# 12 viloyat yagona savdo platformasi — arxitektura (bosqich 1)

Manba: Mini_app_yakuniy_audit_qilingan_v5_1_.md
Holat: 1-bosqich. Qamrov: §1, §2, §3, §3.1 (CRM qatlami skeleti), §4 (xavfsizlik asoslari).
Qolgan bo'limlar (§5–§46) keyingi bosqichlarda detallashtiriladi.

## 1. Tamoyillar
- Asosiy ma'lumot — PostgreSQL. Yagona manba (source of truth).
- Telegram Bot va Mini App — ikkalasi ham bitta backend API'ga murojaat qiladi. Biznes mantiq faqat backendda.
- Frontendda tugma yashirish xavfsizlik emas. Har so'rovda server tomonida: kimligi, roli, ruxsati, sessiya muddati tekshiriladi.
- Ko'p firma / ko'p do'kon izolyatsiyasi: har jadvalda tegishli `company_id` yoki `store_id`, serverda ruxsat tekshiruvi, zaxira sifatida PostgreSQL RLS.
- Audit log — faqat qo'shiladi (append-only), o'zgartirish va o'chirish trigger bilan taqiqlangan.
- Telegram akkaunti Super Adminning yagona kaliti emas. Super Admin uchun alohida ikkinchi omil (TOTP/2FA) majburiy.

## 2. Komponentlar
| Komponent | Vazifa | Texnologiya (tanlov) |
|---|---|---|
| backend/api | REST API, biznes mantiq, ruxsatlar | Node.js + TypeScript (Fastify) — tanlov, §3 talabi "ishonchli server" |
| bot | Telegram Bot, buyruqlar, bildirishnomalar | grammY |
| miniapp | Mini App UI (iste'molchi va kabinetlar) | React + Vite, Telegram WebApp SDK |
| worker | Sinxronlash, xabar yuborish, backup, CRM navbat | BullMQ (Redis) |
| db | Asosiy ma'lumotlar | PostgreSQL 16 |
| storage | Rasmlar va fayllar | S3-mos (MinIO lokal, prod — tanlanadi) |
| redis | Navbat, rate limit, sessiya kesh | Redis 7 |

Eslatma: texnologiya tanlovi taxmin emas, qaror. Agar kelishilmagan bo'lsa, shu qaror o'zgartirilishi mumkin — `// FILL:` yoki hujjatda belgilanadi.

## 3. Qatlamlar (backend)
1. transport — HTTP route, validatsiya (zod), auth middleware
2. auth — Telegram initData tekshiruvi, sessiya, 2FA (Super Admin uchun majburiy)
3. policy — ruxsat tekshiruvi (role + permission + scope: company/store/region)
4. domain — savdo, katalog, narx, ombor, buyurtma qoidalari
5. persistence — PostgreSQL (repository), tranzaksiyalar
6. integrations — CRM adapterlari (registry/plugin), to'lov, xarita
7. jobs — worker navbati, backoff, idempotency key

Har modul o'z qatlamidan tashqariga bog'liq emas. Domain Telegram yoki HTTP ni bilmaydi.

## 4. Ruxsat modeli
- `roles` (super_admin, company_owner, store_owner, manager, assistant, customer, wholesaler)
- `permissions` (kod: `product.price.update`, `order.status.change`, ...)
- `role_permissions`, `user_roles` (scope bilan: global | company_id | store_id | region_id)
- Super Admin vakolatlari alohida ro'yxatda; o'zgarishi audit ga yoziladi va ogohlantirish yuboradi.

## 5. Xavfsizlik asoslari (1-bosqich darajasi)
- HTTPS, secret faqat server tomonida (env / secret manager), frontendda hech qanday kalit yo'q.
- Login/logout, noto'g'ri kirish, sessiya bekor qilish — audit ga.
- Parol, 2FA kodi, token jurnalga yozilmaydi.
- Super Admin uchun: mustaqil parol + TOTP, favqulodda bloklash flagi (`system_settings.emergency_lock`).
- Backup: kunlik, shifrlangan, alohida joyda; tiklashni sinash — keyingi bosqich.

## 6. CRM integratsiya qatlami (§3.1 skeleti)
- `CrmAdapter` interfeysi: connect, test_connection, pull_products, pull_stock, pull_prices, pull_orders, push_order, push_order_status, pull_customers. Qo'llanmagan funksiya `NotSupported`.
- Registry orqali ulanish. Yangi CRM uchun core kod o'zgarmaydi.
- Push har doim `idempotency_key` bilan. Qayta urinish eksponensial backoff.
- Webhook bor bo'lsa asosiy, yo'q bo'lsa faqat polling.
- Vendor API hujjatlari tasdiqlanmagan. Adapter endpoint/auth/maydonlari `// FILL:` bilan belgilangan, xotiradan yozilmagan.

Vendor holati (§3.1, 2026-12-17): SalesDoctor va Smartup — ommaviy hujjat topilmadi, vendordan so'raladi. Bitrix24/amoCRM — qisman. MoySklad/iiko — tekshirilmagan.

## 7. Bosqichlar xaritasi (§2)
| # | Bosqich | Holat |
|---|---|---|
| 1 | Arxitektura + DB sxemasi + docker karkas | ✅ bu zip |
| 2 | PostgreSQL migratsiyalar (to'liq) | keyingi |
| 3 | Backend va API | |
| 4 | Telegram bot | |
| 5 | Mini App | |
| 6–9 | Super Admin, firma, do'kon, menejer kabinetlari | |
| 10–13 | Iste'molchi UI, mahsulot/narx, savat/buyurtma, ombor/yetkazish | |
| 14 | CRM integratsiya | |
| 15–17 | Xarita, xabarlar, hisobot | |
| 18 | To'lov tizimlari | |
| 19 | Xavfsizlik va avtomatik testlar | |
| 20 | Yakuniy tekshiruv va joylash | |

## 8. Ochiq savollar (// FILL)
- Mini App hosting va domen — FILL
- Object storage prod provayderi — FILL
- To'lov provayderlari ro'yxati — FILL (§25)
- Kengaytirilgan xavfsizlik (§4–§14 Super Admin mustaqil kirishi, zaxira admin usuli) — qaysi usul tanlanadi: FILL
- CRM vendor hujjatlari — FILL (SalesDoctor, Smartup endpoint/auth/maydonlar)
