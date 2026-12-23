-- Sinov: 001 → 002 → 003 ustiga. Hammasi tranzaksiyada, oxirida ROLLBACK (baza toza qoladi).
-- Ishga tushirish: psql -v ON_ERROR_STOP=1 -f tests/test_002_003.sql
BEGIN;
DO $t$
DECLARE
  reg bigint; u_owner bigint; u_plain bigint; u_sa bigint;
  c1 bigint; s1 bigint; prod bigint; plan smallint;
  caught boolean; n_before bigint; n_after bigint;
BEGIN
  INSERT INTO countries (code, name) VALUES ('UZ', 'O''zbekiston') ON CONFLICT DO NOTHING;
  INSERT INTO regions (country_id, name)
    SELECT id, 'Test viloyat' FROM countries WHERE code = 'UZ' RETURNING id INTO reg;

  INSERT INTO users (telegram_id, full_name) VALUES (1001, 'Firma egasi') RETURNING id INTO u_owner;
  INSERT INTO users (telegram_id, full_name) VALUES (1002, 'Oddiy') RETURNING id INTO u_plain;

  -- T1 §6/§41.2: yangi firma default pending
  INSERT INTO companies (name, owner_id) VALUES ('Test firma', u_owner) RETURNING id INTO c1;
  IF (SELECT status FROM companies WHERE id = c1) <> 'pending' THEN RAISE EXCEPTION 'T1: firma default pending emas'; END IF;
  RAISE NOTICE 'T1 OK: firma default pending';

  -- T2 §41.3: yangi mahsulot default hidden
  INSERT INTO products (name) VALUES ('Test mahsulot') RETURNING id INTO prod;
  IF (SELECT status FROM products WHERE id = prod) <> 'hidden' THEN RAISE EXCEPTION 'T2: mahsulot default hidden emas'; END IF;
  RAISE NOTICE 'T2 OK: mahsulot default hidden';

  -- T3 §41.3: firmaga biriktirilgan mahsulot default ko'rinmaydi
  INSERT INTO company_products (company_id, product_id) VALUES (c1, prod);
  IF (SELECT is_visible FROM company_products WHERE company_id = c1 AND product_id = prod) THEN
    RAISE EXCEPTION 'T3: company_products default ko''rinadi';
  END IF;
  RAISE NOTICE 'T3 OK: biriktirilgan mahsulot default yashirin';

  -- T4 §41.6: faol obuna + 2 bepul yordamchi
  SELECT id INTO plan FROM subscription_plans WHERE code = 'monthly';
  INSERT INTO company_subscriptions (company_id, plan_id, status, starts_at, ends_at)
    VALUES (c1, plan, 'active', now(), now() + interval '30 days');
  INSERT INTO company_staff_limits (company_id) VALUES (c1);
  IF company_staff_available(c1) <> 2 THEN RAISE EXCEPTION 'T4: bepul limit 2 emas (%)', company_staff_available(c1); END IF;
  RAISE NOTICE 'T4 OK: faol obunada bepul limit 2';

  -- T5 §41.6: obuna yo'q bo'lsa bepul limit ishlamaydi
  INSERT INTO companies (name, owner_id) VALUES ('Obunasiz firma', u_owner) RETURNING id INTO n_after;
  INSERT INTO company_staff_limits (company_id) VALUES (n_after);
  IF company_staff_available(n_after) <> 0 THEN RAISE EXCEPTION 'T5: obunasiz firmada limit 0 emas'; END IF;
  RAISE NOTICE 'T5 OK: obunasiz firmada bepul limit yo''q';

  -- T6 §41.6: bir vaqtda ikkita jonli obuna taqiqlangan
  caught := false;
  BEGIN
    INSERT INTO company_subscriptions (company_id, plan_id, status) VALUES (c1, plan, 'trial');
  EXCEPTION WHEN unique_violation THEN caught := true; END;
  IF NOT caught THEN RAISE EXCEPTION 'T6: ikkinchi jonli obuna ruxsat etildi'; END IF;
  RAISE NOTICE 'T6 OK: bitta jonli obuna qoidasi';

  -- T7 §13.2: ochiq do'kon parolini oddiy foydalanuvchi belgilay olmasin
  INSERT INTO stores (company_id, name) VALUES (c1, 'Test do''kon') RETURNING id INTO s1;
  caught := false;
  BEGIN
    INSERT INTO store_access_passwords (store_id, password_hash, kind, set_by)
      VALUES (s1, 'hash', 'public_customer', u_plain);
  EXCEPTION WHEN others THEN caught := true; END;
  IF NOT caught THEN RAISE EXCEPTION 'T7: oddiy foydalanuvchi ochiq parol qo''ydi'; END IF;
  RAISE NOTICE 'T7 OK: ochiq parolni faqat Super Admin belgilaydi';

  -- T8 §13: bir do'konda bitta faol maxfiy va bitta faol ochiq parol
  INSERT INTO users (telegram_id, full_name, is_super_admin, mfa_enabled)
    VALUES (1003, 'Super Admin', true, true) RETURNING id INTO u_sa;
  INSERT INTO store_access_passwords (store_id, password_hash, kind, set_by)
    VALUES (s1, 'hash-pub', 'public_customer', u_sa);
  caught := false;
  BEGIN
    INSERT INTO store_access_passwords (store_id, password_hash, kind, set_by)
      VALUES (s1, 'hash-pub2', 'public_customer', u_sa);
  EXCEPTION WHEN unique_violation THEN caught := true; END;
  IF NOT caught THEN RAISE EXCEPTION 'T8: ikki faol ochiq parol ruxsat etildi'; END IF;
  RAISE NOTICE 'T8 OK: bir do''konda bitta faol ochiq parol';

  -- T9 §22: min buyurtma default 0 va do'kon egasi o'zgartira olmaydi (locked)
  IF (SELECT min_order_amount FROM stores WHERE id = s1) <> 0 THEN RAISE EXCEPTION 'T9: min summa default 0 emas'; END IF;
  IF NOT (SELECT min_order_locked FROM stores WHERE id = s1) THEN RAISE EXCEPTION 'T9: min summa locked emas'; END IF;
  RAISE NOTICE 'T9 OK: min summa default 0, locked';

  -- T10 §3.1 / §32: Super Admin mfa yo'q bo'lsa yaratilmasin
  caught := false;
  BEGIN
    INSERT INTO users (telegram_id, full_name, is_super_admin, mfa_enabled)
      VALUES (1004, 'MFA siz SA', true, false);
  EXCEPTION WHEN check_violation THEN caught := true; END;
  IF NOT caught THEN RAISE EXCEPTION 'T10: MFA siz Super Admin yaratildi'; END IF;
  RAISE NOTICE 'T10 OK: Super Admin uchun MFA majburiy';

  -- T11 §8, §9: oddiy foydalanuvchi super_admin rolini bera olmasin
  PERFORM set_config('app.actor_id', u_plain::text, true);
  caught := false;
  BEGIN
    INSERT INTO user_roles (user_id, role_id, scope_type)
      SELECT u_owner, id, 'global' FROM roles WHERE code = 'super_admin';
  EXCEPTION WHEN others THEN caught := true; END;
  IF NOT caught THEN RAISE EXCEPTION 'T11: oddiy foydalanuvchi super_admin rolini berdi'; END IF;
  RAISE NOTICE 'T11 OK: super_admin rolini faqat Super Admin beradi';

  -- T12 §32: audit append-only va zanjir
  INSERT INTO audit_logs (action, object_type, success) VALUES ('test.a', 'test', true);
  INSERT INTO audit_logs (action, object_type, success) VALUES ('test.b', 'test', true);
  caught := false;
  BEGIN
    UPDATE audit_logs SET action = 'x' WHERE action = 'test.a';
  EXCEPTION WHEN others THEN caught := true; END;
  IF NOT caught THEN RAISE EXCEPTION 'T12: audit o''zgartirildi'; END IF;
  IF verify_audit_chain() <> 0 THEN RAISE EXCEPTION 'T12: audit zanjiri buzilgan'; END IF;
  RAISE NOTICE 'T12 OK: audit append-only, zanjir toza';

  -- T13 §11: favqulodda bloklash o'zgarsa ogohlantirish yoziladi
  SELECT count(*) INTO n_before FROM security_alerts;
  UPDATE system_settings SET value = '{"enabled": true}', updated_by = u_sa WHERE key = 'emergency_lock';
  SELECT count(*) INTO n_after FROM security_alerts;
  IF n_after <= n_before THEN RAISE EXCEPTION 'T13: favqulodda o''zgarish ogohlantirish bermadi'; END IF;
  RAISE NOTICE 'T13 OK: favqulodda bloklash ogohlantirish beradi';

  RAISE NOTICE '=== 002 + 003 testlari: HAMMASI O''TDI ===';
END $t$;
ROLLBACK;
