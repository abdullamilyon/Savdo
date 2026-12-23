# Test muhiti tuzatish (rol qatlami tekshiruvi)

## Nima o'zgardi
- backend/package.json: @electric-sql/pglite ^0.2.12 -> 0.4.4. Sabab: test/_pglite.ts `@electric-sql/pglite/contrib/pgcrypto` ni import qiladi; 0.2.x da bu modul yo'q, testlar yuklanmasdan yiqiladi. 0.4.4 da bor. lock fayl yangilandi.
- backend/test/role_architecture.test.ts: to'g'ridan-to'g'ri db.query natijasida `.rowCount` o'rniga `.rows.length` (pglite 0.4 `rowCount` bermaydi). 3 joy.

## Test natijalari
- Backend to'liq: 239/239 (PostgreSQL 16 bilan, TEST_DATABASE_URL, nomida "test").
- PGlite testlari (role_architecture, route_policy): 14/14.

## Talab
- 12 ta test haqiqiy PostgreSQL talab qiladi: TEST_DATABASE_URL=postgres://user:pass@host:5432/<nomi>_test
- Cabinet va miniapp testlari bu o'zgarishda ishga tushirilmagan.

## Menyu ruxsatlardan (cabinet/js/nav.js) — tuzatish
- BUG: /me/permissions ruxsatlarni obyekt ({code, scopeType, scopeId, source}) qaytaradi, buildNav esa string kutardi. Natija: firma, do'kon va xodim menyusi bo'sh edi (faqat Super Admin va yordamchi ishlardi).
- Tuzatish: permissionCodes() — string va obyektni ikkalasini ham qabul qiladi. buildNav shundan foydalanadi.
- Testlar: cabinet/test/nav.test.js 9/9 (server shaklidagi regressiya testi qo'shildi); backend/test/nav_policy.test.ts 2/2 (menyu needs kodlari DB seed da, helper kodlari HELPER_PERMS da).
- Backend umumiy: 241/241.
- cabinet pages.test.ts jsdom talab qiladi; bu o'zgarishda ishga tushirilmagan.

## Rol bo'yicha haqiqiy login testi
- backend/test/menu_login.test.ts (4/4): /auth/telegram -> /me/permissions -> cabinet nav.js buildNav.
  - Super Admin: SA bo'limlari, firma/do'kon yo'q.
  - firma egasi: co-dashboard, co-approvals; sa-* yo'q.
  - do'kon egasi (store_owner, store scope): st-dashboard, st-password.
  - iste'molchi: menyu bo'sh.
- miniapp: menyu yo'q (bir ekranli Mini App, rol bo'yicha navigatsiya yo'q). shu sababli miniappga o'zgartirish kiritilmadi.

## Menyu va asosiy endpoint mosligi
- backend/test/nav_routes.test.ts (18/18): har menyu bo'limining asosiy GET/PUT endpointi policy-map da menyu `needs` ruxsatini talab qiladi.
- TUZATISH: st-dashboard menyusi store.view talab qilardi, lekin /stores/:id/summary report.view talab qiladi. menyu report.view ga moslandi. store_owner ikkala ruxsatni ham oladi, shuning uchun egalar uchun o'zgarish yo'q.
- Ochiq (yozish amallari, menyu testidan tashqari):
  - st-password: menyu store.view bilan ko'rsatiladi, lekin reveal faqat tasdiqlangan do'kon egasi uchun (AUTH_SELF). store.view li manager sahifani ko'radi va 403 oladi.
  - co-products: ko'rinish almashtirish product.visibility.manage talab qiladi, menyu esa product.view.
  - co-orders / st-orders: holat o'zgartirish order.accept/reject/status.change talab qiladi, menyu esa order.view.
- Backend umumiy: 263/263.

## Yozish tugmalari ruxsatga bog'landi
- cabinet/js/crud.js: formCard({perm}) va listCard({actionPerm}). ruxsat yo'q bo'lsa forma/tugma DOM ga chiqmaydi. perm massiv bo'lsa any-of.
- cabinet/js/nav.js: permCheckFor(perms). app.js route() har safar setPermCheck(...) qiladi.
- ulangan sahifalar: co-products (narx: product.price.update; rasm qo'shish/o'chirish: product.edit; ko'rinish: product.visibility.manage), co-orders va st-orders (holat: order.accept|reject|status.change).
- Ochiq: qolgan yozish formalari (chegirma, xodim, firma/do'kon sozlamalari, to'lov, inventar, yetkazib berish) hali perm bilan belgilanmagan. ular backend 403 beradi, UI esa ko'rsatadi. shu namunada qo'shiladi.
- Testlar: cabinet nav.test.js 13/13 (permCheckFor qo'shildi); pages.test.js 7/7 (jsdom bilan; co-products ruxsatsiz holat tekshiriladi). backend 263/263.

## Qolgan firma va do'kon yozish formalari
- co-company (company.manage), co-discounts (pricing.manage; tugatish ham), co-staff (staff.manage; o'chirish ham), st-settings (store.manage), st-inventory (inventory.manage), st-payments (payment.manage), st-delivery (delivery.manage|handle), st-staff (staff.manage; o'chirish ham).
- co-approvals: do'kon tasdiqlash (store.approve), mahsulot so'rovi qabul/rad (store.assortment.decide). cabinet/js/crud.js dagi can() orqali.
- ochiq: st-password reveal — AUTH_SELF (faqat tasdiqlangan egasi), perm gate yo'q, chunki backend ham perm emas, egalik tekshiradi.
- SA sahifalari (sa-*) bu o'zgarishga kirmaydi: ular helper/SA qatlamida.
- backend/test/cabinet_perm_codes.test.ts (3/3): kabinetdagi perm/actionPerm/can() kodlari permissions jadvalida bor.
- Testlar: backend 266/266 (PostgreSQL 16), cabinet nav 13/13, pages 7/7.

## Super Admin sahifalari: yozish gating (yordamchi uchun)
- Backend haqiqati: ko'pchilik SA yozish endpointlari `SA` (faqat Super Admin). yordamchi uchun ochiq: users.manage (rol berish/olib tashlash, holat), companies.edit (firma/do'kon holati), message.send (xabar).
- cabinet/js/nav.js: SUPER_ADMIN_ONLY = 'super_admin' tokeni. permCheckFor endi helperPermissions ni ham hisobga oladi.
- sa-catalog: barcha formalar super_admin (11/11).
- sa-ops: obuna, hudud, limitlar super_admin; firma holati companies.edit; do'kon bloklash companies.edit; do'kon tasdiqlash super_admin.
- sa-users: rol berish/olib tashlash va holat users.manage; "Sessiyalar" tugmasi super_admin.
- sa-companies: holat tugmasi companies.edit.
- sa-broadcast: o'zgarmadi (message.send backend bilan mos).
- Ochiq: sa-security, sa-blocks, sa-roles, sa-helpers, sa-audit — nav da helper kaliti yo'q, faqat Super Admin ko'radi, shu sababli gating qo'shilmadi.
- backend/test/cabinet_perm_codes.test.ts: kodlar permissions YOKI HELPER_PERMS da bo'lishi shart (ikki namespace).
- Testlar: backend 266/266; cabinet nav 15/15; pages 8/8 (sa-catalog yordamchi testi qo'shildi).

## SA-only sahifalar: page-level guard
- cabinet/js/crud.js: denyUnlessSuperAdmin(root). ruxsat yo'q bo'lsa "Bu bo'lim sizga ochiq emas" chiqadi, API so'rovi yuborilmaydi.
- qo'llangan: sa-security, sa-blocks, sa-roles, sa-helpers, sa-audit. (nav'da helper kaliti yo'q, bu defense-in-depth.)
- testlar: pages.test.js: yordamchi rad oladi va API 0 so'rov; Super Admin sahifani ko'radi.
- backend 291/291 (real PostgreSQL). cabinet nav 15/15, pages 11/11.
- Qo'lda brauzer/Telegram sinovi bu muhitda imkonsiz (Telegram yo'q, brauzer yo'q); faqat jsdom va HTTP-integratsiya testlari.
