# 2-bosqich hisoboti — PostgreSQL migratsiyalar (§4–§14, §41)

## Nima yaratildi
- db/migrations/002_rules_subscriptions_visibility.sql
  - §6, §41.2: firma va do'kon default `pending`, tasdiqlash maydonlari
  - §5: districts, company_regions, company_districts, store_districts
  - §7–§9: rollar seedi (super_admin, super_admin_assistant, company_owner, store_owner, manager, assistant, customer), ruxsat seedi, individual grants (scope bilan)
  - §41.3–§41.5: mahsulot default hidden, company_category_rules, store_product_rules, product_area_rules
  - §41.10: super_admin_blocks (eng yuqori ustuvorlik)
  - §13: store_access_passwords ikki turi (private_cabinet, public_customer), bitta faol parol qoidasi, ochiq parolni faqat Super Admin belgilashi (trigger), urinishlar jurnali
  - §22: stores.min_order_amount default 0, min_order_locked
  - §41.6–§41.7: subscription_plans (1/3/6/12 oy), company_subscriptions (bitta jonli obuna), services, company_services, subscription_payments, company_staff_limits, company_staff_available() funksiyasi
- db/migrations/003_superadmin_security.sql
  - §4, §11–§14: users.mfa_enabled, Super Admin uchun MFA majburiy (CHECK, NOT VALID)
  - §34: sessions kengaytmasi, trusted_devices (yangi qurilma tasdig'i)
  - §11: security_alerts, alert_channels (Telegram'dan tashqari kanal)
  - §3.1 / favqulodda: emergency_events, emergency_lock o'zgarishi ogohlantirish beradi
  - §35: backups kengaytmasi, backup_restores, tiklash boshlanishi ogohlantirish beradi
  - §32: audit tamper-evident zanjir (audit_row_hash, trigger, verify_audit_chain)
  - Super Admin rolini va belgisini faqat mavjud Super Admin o'zgartirishi (trigger)
- tests/test_002_003.sql — 13 ta tekshiruv, ROLLBACK bilan
- 001_init.sql o'zgartirilmadi.

## Qaysi bo'lim bilan bog'lanadi
§4, §5, §6, §7–§9, §11–§14, §22, §32, §34, §35, §41 (1–14 qatorlar).

## Qanday test qilindi
Sinov natijasi quyida. Agar "ishga tushmadi" yozilgan bo'lsa, sabab ham shu yerda.

## Tayyor emas yoki ochiq
- Bootstrap: birinchi Super Admin yaratish trigger'larni vaqtincha o'chirib (superuser) qilinadi. Qo'lda jarayon, dokumentlashtirilishi kerak.
- Ko'p parallel so'rovda limit: company_staff_available() faqat hisoblaydi. Qo'shishdan oldin app tranzaksiyada company_staff_limits qatorini FOR UPDATE bilan qulflashi shart (backend bosqichida).
- Obuna narxlari (subscription_plans.price, services.price): FILL, Super Admin kiritadi.
- Tuman qoidasining viloyat ruxsatiga bog'liqligi: app va view darajasida, hali view yozilmagan.
- Trusted device, login_attempts, alert_channels: jadval bor, logika backendda (3-bosqich).
- Telegram/email ogohlantirish yuborish: worker, 3–4-bosqich.
- Mini App va bot: bu bosqichda yo'q.

## Sinov natijasi (haqiqiy PostgreSQL 16)
- 001 → 002 → 003 ketma-ketlikda xatosiz qo'llandi.
- tests/test_002_003.sql: T1–T13 hammasi O'TDI, ROLLBACK bilan baza toza.
- Eslatma: T11 har qanday xatoni qabul qiladi (WHEN OTHERS). Trigger xabarini aniq tekshirish keyingi qadamda qo'shiladi.
