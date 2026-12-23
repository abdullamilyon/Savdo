# Kabinet UI: modul ↔ endpoint xaritasi

Kirish: Telegram initData (firma, do'kon, iste'molchi) yoki Super Admin (Telegram ID + parol + TOTP).
Menyu ruxsatdan yasaladi (cabinet/js/nav.js). Ruxsat yo'q bo'lim ko'rinmaydi, lekin haqiqiy himoya backendda.

| Modul | Sahifa (page) | Endpointlar | Ruxsat |
|---|---|---|---|
| Bosh sahifa (SA) | sa-dashboard | GET /admin/stats | stats.view |
| Firmalar | sa-companies | GET /admin/companies, POST /admin/companies/:id/status | companies.view / edit |
| Firma/do'kon boshqaruvi | sa-ops | GET /admin/map?kind=store, POST /admin/stores/:id/status, /approve, /admin/companies/:id/subscription, /regions | SA |
| Foydalanuvchilar | sa-users | GET /admin/users, POST /admin/users/:id/status, /roles, /sessions/revoke-all, DELETE /admin/user-roles/:id | users.manage |
| Katalog | sa-catalog | GET /categories, POST/PUT /admin/categories, POST/PUT /admin/products, activate, variants, images, DELETE /admin/product-images, POST /admin/company-products, PUT /admin/companies/:id/inventory, images-permission | SA |
| Xarita | sa-map | GET /admin/map | companies.view |
| Xabar yuborish | sa-broadcast | POST /admin/broadcasts/preview, POST /admin/broadcasts, POST /admin/broadcasts/:id/send, GET /admin/broadcasts | message.send |
| Taqiqlar | sa-blocks | GET/POST /admin/super-admin-blocks, DELETE /admin/super-admin-blocks/:id | SA |
| Yordamchilar | sa-helpers | GET/POST /admin/helpers, PUT /admin/helpers/:userId | SA |
| Rollar | sa-roles | GET/POST /admin/roles, PUT /admin/roles/:code/permissions, DELETE /admin/roles/:code | SA + MFA |
| Limitlar | sa-limits | GET/PUT /admin/limits | SA |
| Hisobotlar | sa-reports | GET /admin/reports/overview | stats.view |
| Xavfsizlik | sa-security | /admin/security/status, emergency-lock, alerts, sessions, devices | SA + MFA |
| Audit | sa-audit | GET /admin/audit (sahifalash) | SA + MFA |
| Firmam | co-dashboard | GET /me/companies, /companies/:id/summary | company.view |
| Firma sozlamalari | co-company | PUT /companies/:id, PUT /companies/:id/location | company.manage |
| Do'konlar (tasdiqlash) | co-approvals | GET /companies/:id/store-approvals, POST .../stores/:sid/approve, .../assortment-requests/:rid/decision | store.approve |
| Mahsulotlar | co-products | GET /companies/:id/products, POST .../variants/:vid/price, .../products/:pid/visibility, .../products/:pid/images, DELETE .../product-images/:imgId | product.* |
| Chegirmalar | co-discounts | GET/POST /companies/:id/discounts, POST .../:did/end | pricing.manage |
| Buyurtmalar | co-orders | GET /companies/:id/orders, POST .../orders/:oid/status | order.view |
| Xodimlar | co-staff | GET/POST/DELETE /companies/:id/staff, grants | staff.manage |
| Moliya | co-finance | GET /companies/:id/ledger | report.view |
| Hisobot | co-reports | GET /companies/:id/reports/sales, /export (CSV) | report.view / report.export |
| Do'kon (bosh) | st-dashboard | GET /me/stores, /stores/:id/summary | store.view |
| Do'kon buyurtmalari | st-orders | GET /stores/:id/orders, POST .../orders/:oid/status | order.view |
| Sozlamalar | st-settings | PUT /stores/:id/settings, /location, /contact, /delivery, PUT /stores/:id/districts | store.manage |
| Ombor | st-inventory | GET /stores/:id/inventory, PUT .../inventory/:vid, POST .../movements, GET .../movements, PUT .../availability, PUT .../min | inventory.manage |
| To'lovlar | st-payments | GET/POST /stores/:id/orders/:oid/payments, POST /stores/:id/payments/:pid/refund | payment.manage |
| Yetkazib berish | st-delivery | GET /stores/:id/deliveries, POST .../deliveries/:did/status | delivery.handle |
| Do'kon moliyasi | st-finance | GET /stores/:id/finance, /ledger | report.view |
| Do'kon xodimlari | st-staff | GET /stores/:id/staff, DELETE, grants | staff.manage |
| Do'kon hisoboti | st-reports | GET /stores/:id/reports/sales, /export (CSV) | report.view |
| Do'kon paroli | st-password | GET /me/stores, POST /stores/:id/password/reveal | store.view |

## Chegara (ochiq)
- Iste'molchi vitrinasi (katalog, savat, buyurtma) cabinet da yo'q: u miniapp da. cabinet — boshqaruv kabineti.
- Xarita chizilmaydi: filtrlangan ro'yxat. lat/lng ko'rsatiladi, xarita tasvirlash keyingi qadam.
- Mahsulot ro'yxati admin uchun endpoint yo'q: mahsulot ID si bilan ishlanadi.
- Tuman ro'yxati endpoint yo'q: st-settings da tuman ID lari vergul bilan kiritiladi.
- Rasm: faqat https URL (fayl yuklash yo'q).
- Jadvallar: ba'zi endpoint javob shakli (masalan, ombor, moliya, ledger) noma'lum bo'lsa, ustunlar kalitlardan avtomatik chiqadi.
- .xlsx va PDF eksport yo'q, CSV bor.
- Brauzer/Telegram WebView da ishga tushirilmagan. jsdom testlari bor.
