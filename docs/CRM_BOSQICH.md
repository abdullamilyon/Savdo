# CRM integratsiya qatlami (audit §3.1) — 1-qism

## Qilingan
- db/migrations/013_crm_integration.sql: crm_connections ni 001 dagi sxema ustiga kengaytiradi (001 tahrirlanmagan). crm_entity_map, crm_sync_jobs, crm_sync_logs yangi. idempotency_key UNIQUE. cheklovlar NOT VALID.
- backend/src/crm/adapter.ts: CrmAdapter interfeysi (connect/test_connection, pull_*, push_order, push_order_status, pull_customers). CrmError kodlari: NOT_SUPPORTED, AUTH, NETWORK, RATE_LIMIT, PARTIAL, BAD_RESPONSE, UNKNOWN_CRM. retryable faqat NETWORK va RATE_LIMIT.
- backend/src/crm/backoff.ts: eksponensial backoff (30s, 60s, ... cap 1 soat).
- backend/src/crm/registry.ts: registerAdapter(); yangi CRM core o'zgartirmasdan ulanadi.
- backend/src/crm/connections.ts: kredensial encryptSecret bilan shifrlanadi; getConnectionForTenant tenant bo'yicha tekshiradi (boshqa firma/do'kon null); audit faqat tur va egasini yozadi.
- backend/src/crm/queue.ts: enqueueJob (idempotency, ON CONFLICT), claimNextJob (FOR UPDATE SKIP LOCKED), completeJob, failJob (backoff, max_attempts), redact (kredensial xato matnida yashiriladi).
- backend/src/crm/worker.ts: runOnce — bitta job, adapter resolver DI bilan (testlanadi).
- backend/test/crm_core.test.ts: 13/13.

## Vendor adapterlar — HOZIR HAMMASI NOT_SUPPORTED
Spec bo'yicha vendor hujjati tasdiqlanmagan, shu sababli hech bir endpoint yozilmagan.
- salesdoctor: FILL — vendor REST API endpoint, auth, maydon nomlari.
- smartup: FILL — ommaviy API hujjati topilmadi.
- moysklad, iiko: FILL — hujjat hali tekshirilmagan.
- bitrix24, amocrm: FILL — to'liq hujjat hali tekshirilmagan (qisman).
Kerak: har vendor uchun sandbox akkaunt va hujjat havolasi.

## Ochiq (spec bo'yicha, hali yo'q)
- webhook qabul qilish (imzo tekshiruvi) va polling zaxirasi.
- vendor limitiga mos throttling (hozir faqat backoff).
- pull_* natijalarini crm_entity_map orqali mahsulot/narx/qoldiqqa mapping.
- CRM dan kelgan yangi mahsulot tasdiq navbatiga tushishi (katalogga to'g'ridan-to'g'ri yozilmasligi).
- buyurtma holatini 7 platforma holatiga mapping va ruxsat etilgan o'tishlar.
- minimal summa va chegirmani push oldidan tekshirish; iste'molchi telefonini cheklash.
- Super Admin CRM holat paneli (UI).
- worker jarayoni: hozir faqat runOnce; doimiy ishchi (loop/cron) va serverga ulash yo'q.
- RLS: tenant tekshiruvi kod darajasida; PostgreSQL RLS yo'q.
- Push uchun adapterga job.id asosidagi kalit beriladi (qayta urinishda barqaror). vendor tomonida idempotentlik header'i hali tekshirilmagan.

## Testlar
- crm_core.test.ts 13/13 (PGlite).
- backend umumiy: 279/279 (real PostgreSQL 16, 013 migratsiya bilan).
- typecheck: 0 xato.

## 2-qism (vendorga bog'liq bo'lmagan qism)
- db/migrations/014_crm_proposals.sql: crm_product_proposals (vendor mahsuloti tasdiq navbatida, UNIQUE(connection_id, external_id)).
- crm/order-rules.ts:
  - mapIncomingStatus: CRM holati platforma holatiga faqat mapping va order-state.canTransition orqali o'tadi. terminal holatdan chiqmaydi.
  - prePushCheck: minimal summa tekshiruvi; yetkazish to'lovi minimalga qo'shilmaydi.
  - crmOrderPayload: telefon faqat do'kon ulanishiga ketadi, firmaga emas.
- crm/webhook.ts: verifyWebhookSignature (HMAC-SHA256, timingSafeEqual), handleWebhook (imzo -> parse -> idempotent job). vendor header nomi va event formati FILL (parse callback).
- crm/scheduler.ts: schedulePolls (faol ulanishlar, 15 daqiqalik bucket, idempotent). pull_stock faqat companies.inventory_enabled=true bo'lsa (canSyncStock).
- crm/proposals.ts: recordProductProposal (pending, tasdiqlangan qatorga tegmaydi), decideProposal (faqat isSuperAdmin). katalogga yozish Super Admin ishi (mavjud admin endpoint orqali), avtomatik emas.
- Testlar: crm_rules.test.ts 7/7. crm_core.test.ts 13/13.

## Hali yo'q (vendorga bog'liq)
- 6 vendor adapteri: NOT_SUPPORTED (FILL). haqiqiy endpoint/auth/maydonlar sandbox va hujjat kelgach.
- webhook uchun HTTP route yo'q: route policy (PUBLIC, imzo bilan) va vendor header nomi kerak.
- pull natijalarini mahsulot/narx/qoldiqqa mapping (adapter javobi shakli ma'lum bo'lgach).
- doimiy worker jarayoni (loop/cron) va schedulePolls ni chaqiruvchi cron.
- Super Admin CRM panel (UI).
- PostgreSQL RLS yo'q; tenant tekshiruvi kod darajasida.
- proposals.decideProposal ni HTTP route ga ulashda SA tekshiruvi requireSaMfa orqali bo'lishi shart.

## 3-qism (SA API, runner, ulanish)
- backend/src/crm-admin.ts (SA, requireSaMfa): GET /admin/crm/connections (kredensialsiz), GET /admin/crm/jobs[?status=], GET /admin/crm/proposals, POST /admin/crm/proposals/:id/decide {approve} (qayta qaror 409), POST /admin/crm/jobs/:id/retry (faqat failed), POST /admin/crm/poll (bucket takror yaratmaydi).
- policy-map.ts: 6 ta yangi route SA deklaratsiyasi bilan.
- backend/src/crm/runner.ts: startCrmWorker — har tick: schedulePolls + ko'pi bilan 50 job. bir vaqtda bitta tick. xatolar loglanadi, to'xtamaydi.
- server.ts: CRM_WORKER=1 bo'lsa ishga tushadi. standart o'chiq (vendor adapterlari NOT_SUPPORTED).
- Testlar: crm_admin.test.ts 5/5 (real PostgreSQL + HTTP): SA bo'lmagan 401/403, kredensial javobda yo'q, taklif 409, retry, poll bucket.

## Hali yo'q
- vendor adapterlari (FILL).
- webhook HTTP route (vendor header nomi kerak).
- pull javoblarini mapping.
- SA CRM paneli UI (faqat API).

## 4-qism (SA CRM paneli, UI)
- cabinet/js/pages/sa-crm.js: Ulanishlar, Navbat (holat filtri, failed uchun "Qayta urinish"), Mahsulot takliflari (Tasdiqlash / Rad), "Pollni boshlash".
- nav.js: sa-crm (faqat Super Admin). app.js: PAGES ro'yxatiga ulangan.
- Kredensiallar UI ga chiqmaydi (backend javobida yo'q).
- Testlar: cabinet nav 15/15, pages 9/9 (sa-crm: bo'limlar, failed uchun qayta urinish, taklif tugmalari). backend 291/291.
- Brauzerda qo'lda ko'rilmagan.

## 5-qism (worker jarayoni, nonce tozalash)
- backend/src/crm/worker-main.ts: CRM worker alohida jarayon. `node dist/crm/worker-main.js`. SIGTERM/SIGINT da: yangi tick yo'q, joriy batch tugaydi, pool yopiladi.
- startCrmWorker stop() endi Promise: joriy tick tugashini kutadi (graceful). oldin stop() darhol qaytardi, pool yopilishi ishlayotgan ulanishga tegishi mumkin edi.
- prod compose: crm-worker xizmati, profile `crm` (standart o'chiq), stop_grace_period 30s, PORT yo'q.
- payments.ts: pruneWebhookNonces(c, hours=48) — handler va cron uchun. cron: alohida skript yo'q, hozircha handler har chaqiruvda tozalaydi.
- Testlar: crm_runner.test.ts 5/5 (bajarilish, stop, NOT_SUPPORTED, resolver xatosi, majburiy sozlama), payments_nonce_prune.test.ts 2/2.
- Eslatma: worker-main hozir faqat ulanish va tsikl; vendor adapterlari NOT_SUPPORTED, shuning uchun crm profile ni vendor tasdiqlanmaguncha yoqmang.
