-- 005: 4-bosqich — Super Admin kabineti (§8, §9, §4, §11–§14, §32, §34).
-- Telegram initData yagona kalit emas: admin kabineti amallari mustaqil parol + TOTP sessiyasini talab qiladi.
BEGIN;

-- Parol tekshirilgandan keyin, TOTP kutilayotgan qisqa muddatli challenge.
-- Bu token oddiy sessiya emas: hech qanday route'ni ochmaydi, faqat /admin/auth/totp uchun.
CREATE TABLE sa_login_challenges (
  id          bigserial PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users(id),
  token_hash  text NOT NULL UNIQUE,
  device_hash text NOT NULL,
  ip          inet,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- TOTP replay himoyasi: bir kod ikki marta ishlatilmasin
ALTER TABLE users ADD COLUMN totp_last_step bigint;

-- Yordamchi (§9): alohida akkaunt, individual ruxsatlar. Super Admin emas.
CREATE TABLE super_admin_helpers (
  user_id     bigint PRIMARY KEY REFERENCES users(id),
  is_active   boolean NOT NULL DEFAULT true,
  added_by    bigint NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE super_admin_helper_permissions (
  user_id     bigint NOT NULL REFERENCES super_admin_helpers(user_id) ON DELETE CASCADE,
  perm_code   text NOT NULL CHECK (perm_code IN (
                'companies.view','companies.edit','stores.view','stores.add',
                'users.manage','orders.view','products.manage','stats.view',
                'message.send','reports.export')),
  granted_by  bigint NOT NULL REFERENCES users(id),
  granted_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, perm_code)
);

-- Yordamchi Super Admin bo'la olmaydi (DB darajasida ham)
CREATE OR REPLACE FUNCTION helper_not_super_admin() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND is_super_admin) THEN
    RAISE EXCEPTION 'Super Admin yordamchi etib tayinlanmaydi';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER super_admin_helpers_guard
  BEFORE INSERT OR UPDATE ON super_admin_helpers
  FOR EACH ROW EXECUTE FUNCTION helper_not_super_admin();

-- Firma va do'kon limitlari (§8: "Firma va do'konlar soniga limit belgilash")
INSERT INTO system_settings (key, value)
VALUES ('limits', '{"max_companies": 1000, "max_stores_per_company": 20}')
ON CONFLICT (key) DO NOTHING;

-- Yangi qurilma tasdiqlanishi uchun ishlatiladi; Super Admin qurilmasi ham shu jadvalda
CREATE INDEX sa_challenges_active ON sa_login_challenges (token_hash) WHERE used_at IS NULL;

COMMIT;
