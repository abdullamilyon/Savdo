# Tenant izolyatsiya matritsasi

## Nima tekshiriladi
backend/test/tenant_isolation.test.ts (7/7, haqiqiy PostgreSQL + HTTP):
- Ikki firma (A, B), har birida do'kon. A egasi, A do'kon egasi, B egasi.
- **Pozitiv nazorat:** egasi o'z firmasida 2xx; do'kon egasi o'z do'konida 2xx. (401 ni izolyatsiya deb o'qimaslik uchun.)
- **Izolyatsiya:** policy-map dagi har `perm` route (27 company, 32 store) uchun path `:id` boshqa tenant ga almashtiriladi:
  - firma egasi (A) → B firmasi route lari: 2xx yo'q; faqat 403/404.
  - firma egasi (A) → B do'koni route lari: 2xx yo'q; faqat 403/404.
  - do'kon egasi (A) → B do'koni route lari: 2xx yo'q; faqat 403/404.
  - do'kon egasi (A) → firma darajasidagi route lar (A firmasi id bilan): 2xx yo'q (do'kon roli firma scope ni bermaydi).
  - B egasi → A firmasi va A do'koni GET lari: 2xx yo'q.

## Topilgan va tuzatilgan (ruxsat tartibi)
Tekshiruv tanani parse qilishdan **oldin** bo'lishi kerak (aks holda noto'g'ri tanada ruxsatsiz so'rov 400 oladi va "validatsiya ruxsatdan oldin" holati yuzaga keladi). Quyidagilar tuzatildi:
- POST /companies/:id/orders/:oid/status — holat ruxsatlaridan biri (any-of) avval.
- POST /stores/:id/orders/:oid/status — xuddi shunday.
- POST /stores/:id/deliveries/:did/status — requireAny (policy-map dagi any-of) avval.
- POST /companies/:id/stores — store.manage avval.
- POST /companies/:id/products/:productId/visibility — product.visibility.manage avval.
- PUT /stores/:id/passwords/:kind — do'kon va ruxsat avval, keyin tana.
- DELETE .../staff/:urId/grants/:permission (company va store) — ruxsat avval, keyin permission enum.

## Istisno (sababi bilan)
- POST /companies/:id/staff: ruxsat tanadagi `storeId` ga bog'liq (do'kon egasi firma darajasida ruxsatsiz, lekin o'z do'konida xodim qo'sha oladi). Oldindan firma darajasidagi tekshiruv bu delegatsiyani buzardi (regressiya topildi va qaytarildi). Tana avval tekshiriladi: faqat noto'g'ri tanada 400; ma'lumot oqmaydi.

## Ochiq
- Matritsa "boshqa tenant" ni `:id` (scope) bo'yicha sinaydi. ichki resurs id lari (oid, did, productId, urId) boshqa tenant ning haqiqiy ob'ektlari bilan sinalmagan — 999999 (mavjud emas) bilan. Ya'ni "mavjud ob'ektni boshqa tenant orqali o'zgartirish" holati alohida test talab qiladi (masalan, A do'konining buyurtmasini B do'koni yo'li bilan).
- Ruxsatli foydalanuvchi o'z tenant idagi ma'lumotni ko'rishi (positive) faqat asosiy route lar uchun tekshirilgan.

## Mavjud ob'ektlar (real id lar) — backend/test/tenant_objects.test.ts (10/10)
A ning haqiqiy buyurtma, yetkazish, mahsulot (company_products, approved_by_super_admin=true) va do'kon xodim roli. B egasi o'z yo'lida A id larini yuboradi:
- POST /companies/B/orders/oA/status — 403/404, buyurtma holati o'zgarmaydi.
- POST /stores/B/orders/oA/status — 403/404, o'zgarmaydi.
- POST /stores/B/deliveries/dA/status — 403/404, yetkazish holati o'zgarmaydi.
- POST /companies/B/products/pA/visibility — 403/404, ko'rinish o'zgarmaydi.
- DELETE /companies/B/staff/urA va DELETE /stores/B/staff/urA — 403/404, rol qatori saqlanadi.
Pozitiv nazoratlar (A egalari o'z yo'lida): buyurtma holati 2xx, yetkazish (store_owner, 'ready') 2xx, ko'rinish 2xx, xodim o'chirish 2xx.
Hujum rad etilishi aniq ruxsat sababidan (403/404), biznes qoidasidan (409) emas — testda shunday qat'iy tekshiriladi.

## To'lovlar — backend/test/payments_objects.test.ts (8/8)
- POST /stores/B/orders/oA/payments (do'kon egasi B) — 403/404, to'lovlar soni o'zgarmaydi.
- POST /stores/B/payments/pA/refund — 403/404, to'lov holati o'zgarmaydi.
- GET /stores/B/orders/oA/payments — 403/404, A to'lovi javobda yo'q.
- POST /me/orders/oA/payments (mijoz B) — 403/404, to'lov qo'shilmaydi. (Eslatma: provayder sozlanmagan bo'lsa 503 ownership dan oldin; test uchun PAYMENT_WEBHOOK_SECRET qo'yilgan. Ownership SQL da: user_id = $2.)
- GET /me/orders/oA/payments (mijoz B) — A to'lovi javobda yo'q.
- Pozitiv nazoratlar: mijoz A onlayn to'lov boshlaydi (200) va o'z to'lovlarini ko'radi; do'kon egasi A naqd to'lov qo'shadi va qaytaradi (2xx).
- CRM: /admin/crm/* faqat Super Admin, tenant scope yo'q; firma/do'kon CRM kabinet marshrutlari hali yo'q — shu sababli bu turdagi tenant hujumi hozircha qo'llanilmaydi.
