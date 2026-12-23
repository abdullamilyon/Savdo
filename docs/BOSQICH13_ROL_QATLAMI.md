# 13-bosqich — rol qatlami, do'kon tasdiqlash, ruxsat deklaratsiyasi

Manba: Dizayn.txt, Mini_app_yakuniy_audit_qilingan_v5_1_.md, mavjud backend (001–011).
Dizayn hujjati: ROL_ARXITEKTURASI_VA_KABINETLAR.md.

## 1. Qarorlar (biznes savollari javobi)

| # | Savol | Qaror | Manba |
|---|---|---|---|
| 1 | Firma mahsulotini do'konga qanday sotadi? | Firma do'konga taklif qiladi, do'kon o'z sotuv narxini belgilaydi. Firma iste'molchiga o'zi sotmaydi (keyingi bosqich). | §46.1, §46.11.1 (qaror: standart model) |
| 2 | Do'kon assortimentiga qo'shish firma tasdig'ini talab qiladimi? | Ha. Do'kon so'raydi, firma qabul yoki rad etadi. Faqat firma biriktirgan mahsulot so'raladi. | §46.11.2, Firma tasdig'i |
| 3 | Bitta savatda 3 do'kon: alohida to'lovmi? | Ha. Har do'kon alohida buyurtma va alohida to'lov (mavjud cart.ts tuzilishi). | §46.11.4 |
| 4 | Do'kon kirish paroli qachon chiqadi? | Do'kon firma tomonidan tasdiqlanganda. Parol bir marta ko'rsatiladi (12 belgi, 72 soat), faqat tayinlangan do'kon egasiga. Ochiq matn saqlanmaydi, Telegram'ga yuborilmaydi. Firma egasi va Super Admin parolni ko'ra olmaydi. | §6, §13 |
| 5 | Narx ko'rish paroli har sessiyada qayta so'ralsinmi? | Qaror: qurilmada 24 soat eslab qolinadi (trusted_devices jadvali orqali). ISHLAB CHIQILMAGAN, keyingi bosqich. | §46.11.5 |

## 2. Super Admin tasdiqlash bilan farq

Audit §6: yangi firma va do'kon egalari Super Admin tasdig'idan o'tadi. Firma egasi tasdiqlashi qo'shildi. Super Admin `POST /admin/stores/:id/approve` orqali hamma vaqt aralashishi mumkin (override). Shu tartib tasdiqlansin: FILL.

## 3. Rollar

Mavjud kod `super_admin_assistant` nomini ishlatadi (005 migratsiya). Hujjatdagi `sa_helper` shu rol. Yangi tizim rollari 012 da qo'shildi: wholesaler, support, finance, warehouse, dispatcher, marketing. Kassir, ombor va boshqa rollar Super Admin tomonidan custom rol sifatida yaratiladi (POST /admin/roles).

## 4. O'zgargan fayllar

- db/migrations/012_role_architecture.sql (yangi)
- db/migrations/README.md (012 izohi)
- backend/src/policy-map.ts (yangi): har route uchun ruxsat deklaratsiyasi (kind: public | auth | sa | admin_perm | perm)
- backend/src/route-guard.ts (yangi): deklaratsiyasiz route bo'lsa server ishga tushmaydi
- backend/src/store-approval.ts (yangi): do'kon tasdiqlash, parol bir marta, assortiment
- backend/src/role-catalog.ts (yangi): rol yaratish, ruxsat o'zgartirish (sabab majburiy), custom rol o'chirish, tarix
- backend/src/role-routes.ts (yangi): 8 ta yangi route
- backend/src/app.ts: route yig'uvchi hook, registerRoleRoutes, assertRoutePolicies
- backend/test/_pglite.ts, route_policy.test.ts, role_architecture.test.ts (yangi)
- backend/package.json: test:role skripti, @electric-sql/pglite (devDependency)

## 5. Yangi route lar

- POST /companies/:id/stores/:storeId/approve (firma egasi, store.approve)
- POST /stores/:id/password/reveal (tayinlangan do'kon egasi, bir marta)
- POST /stores/:id/assortment-requests (do'kon, store.assortment.request)
- POST /companies/:id/assortment-requests/:rid/decision (firma, store.assortment.decide)
- GET /admin/roles, POST /admin/roles, PUT /admin/roles/:code/permissions, DELETE /admin/roles/:code (Super Admin, MFA)

## 6. Tekshiruv natijasi

Bajarildi (haqiqiy SQL, PGlite):
- 001..012 migratsiyalar ketma-ket qo'llandi, xato yo'q.
- test:role — 13/13 o'tdi:
  - firma egasi do'konni tasdiqlaydi; boshqa firma tasdiqlay olmaydi
  - parol faqat do'kon egasiga, bir marta; keyin checkStorePassword bilan tekshiriladi; DB da ochiq matn yo'q
  - parol muddati o'tgach ko'rsatilmaydi
  - assortiment: firma biriktirmagan mahsulot rad etiladi; qaror faqat egasi firmasi uchun
  - rol: tizim roli o'chmaydi (trigger), sabab matni majburiy, tarix yoziladi, tarix o'zgartirilmaydi
  - can(): company_owner store.approve oladi; boshqa firma va store_owner olmaydi
  - har route ruxsat deklaratsiyasida, eskirgan yozuv yo'q; deklaratsiyasiz route xato beradi
- tsc --noEmit: xatosiz.

Bajarilmagan / tekshirilmagan:
- Mavjud 13 ta test fayli (api, cart, company_cabinet, ...) PostgreSQL server kerak (DATABASE_URL). Bu muhitda PostgreSQL yo'q, ular ishga tushirilmadi. Ishga tushirish: `npm test` (real Postgres bilan).
- Narx ko'rish paroli qurilmada eslab qolish (§5 yuqorida) — ishlab chiqilmagan.
- Do'kon assortimenti store_products/store_prices bilan bog'lanmagan (keyingi bosqich, §46.1).
- Reklama, murojaat (complaint), ombor inventarizatsiyasi, dispetcher yo'nalishi uchun route lar hali yo'q: ruxsatlar seed qilingan, modul yozilmagan.
- Rol katalogi uchun frontend sahifasi yo'q (faqat API).
- Telegram bot bildirishnomasi do'kon egasiga tasdiq haqida: yozilmagan.

## 7. Ochiq (FILL)

- Super Admin tasdiqlash override tartibi (§2 yuqorida).
- Qurilmada narx paroli: 24 soat — kod.
- Firma egasi tasdiqlagan do'kon uchun Super Admin xabarnomasi.

## 8. Qo'shimcha: /me/permissions, firma tasdiqlash ro'yxati, kabinet UI

- GET /me/permissions: samarali ruxsatlar (rol va grant, scope bilan), yordamchi ruxsatlari, kabinet turi (pickCabinet).
- GET /companies/:id/store-approvals: kutilayotgan do'konlar va mahsulot so'rovlari.
- cabinet/ (yangi): kabinet shell (sidebar + mobil pastki menyu), yagona dizayn (css/theme.css), menyu ruxsatdan (js/nav.js).
  Sahifalar: super admin (bosh sahifa, firmalar bloklash/faollashtirish, rollar: yaratish, ruxsat tahriri sabab bilan, o'chirish),
  firma (ko'rsatkichlar, do'konni tasdiqlash, mahsulot so'rovlarini qabul/rad), do'kon egasi (parolni bir marta ko'rsatish).
  Har xavfli amal oldida tasdiqlash oynasi.
- Testlar: backend 14/14 (PGlite); cabinet 10/10 (node test + jsdom, sahifalar haqiqiy DOM da render qilinadi, API soxta).

Chegara:
- cabinet brauzerda (Telegram WebView) ishga tushirilmagan; faqat jsdom testlari.
- miniapp/ dagi eski admin ekranlari hali bor. cabinet ular o'rnini bosishi uchun keyingi qadam (FILL).
- Hali yo'q: firma mahsulot/narx/buyurtma ekranlari, do'kon buyurtma va ombor ekranlari, moliya, ombor, dispetcher, marketing, mahsulot rasmi.
- Dizayn: tokenlar va asosiy komponentlar bor. to'liq vizual ko'rib chiqish (ranglar, bo'shliqlar, mobil) qo'lda qilinmagan.
