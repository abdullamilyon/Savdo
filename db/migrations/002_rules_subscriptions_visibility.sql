-- 002: §4–§14 (rollar, do'konlar, parollar), §5 (hududlar), §22 (min summa), §41 (ruxsat, taqiq, obuna, limit).
-- 001 dagi jadvallar o'chirilmaydi. Faqat qo'shiladi yoki default o'zgaradi.
BEGIN;

-- §6, §41.2: yangi firma/do'kon default holati — tasdiqlash kutilmoqda
ALTER TABLE users
  ADD COLUMN country_id       bigint REFERENCES countries(id),
  ADD COLUMN approved_by      bigint REFERENCES users(id),
  ADD COLUMN approved_at      timestamptz,
  ADD COLUMN rejection_reason text;

ALTER TABLE companies DROP CONSTRAINT companies_status_check;
ALTER TABLE companies
  ADD CONSTRAINT companies_status_check CHECK (status IN ('pending','active','blocked','rejected','deleted')),
  ALTER COLUMN status SET DEFAULT 'pending',
  ADD COLUMN approved_by bigint REFERENCES users(id),
  ADD COLUMN approved_at timestamptz;

ALTER TABLE stores DROP CONSTRAINT stores_status_check;
ALTER TABLE stores
  ADD CONSTRAINT stores_status_check CHECK (status IN ('pending','active','blocked','rejected','deleted')),
  ALTER COLUMN status SET DEFAULT 'pending',
  ADD COLUMN currency        char(3) NOT NULL DEFAULT 'UZS',
  ADD COLUMN min_order_locked boolean NOT NULL DEFAULT true,   -- §22.4: do'kon egasi o'zgartira olmaydi
  ADD COLUMN min_order_set_by bigint REFERENCES users(id),
  ADD COLUMN approved_by     bigint REFERENCES users(id),
  ADD COLUMN approved_at     timestamptz;

-- §5: tumanlar, firma va do'kon hududlari
CREATE TABLE districts (
  id         bigserial PRIMARY KEY,
  region_id  bigint NOT NULL REFERENCES regions(id),
  name       text   NOT NULL,
  is_active  boolean NOT NULL DEFAULT false,      -- §41.5: yangi hudud avtomatik ruxsat olmaydi
  UNIQUE (region_id, name)
);

CREATE TABLE company_regions (
  company_id bigint NOT NULL REFERENCES companies(id),
  region_id  bigint NOT NULL REFERENCES regions(id),
  is_allowed boolean NOT NULL DEFAULT false,
  set_by     bigint REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, region_id)
);

CREATE TABLE company_districts (
  company_id  bigint NOT NULL REFERENCES companies(id),
  district_id bigint NOT NULL REFERENCES districts(id),
  is_allowed  boolean NOT NULL DEFAULT false,
  set_by      bigint REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, district_id)
);

CREATE TABLE store_districts (                    -- do'konning xizmat hududi (§5, §11)
  store_id    bigint NOT NULL REFERENCES stores(id),
  district_id bigint NOT NULL REFERENCES districts(id),
  PRIMARY KEY (store_id, district_id)
);

-- §7–§9: rollar va ruxsatlar seedi
INSERT INTO roles (code) VALUES
  ('super_admin'), ('super_admin_assistant'), ('company_owner'),
  ('store_owner'), ('manager'), ('assistant'), ('customer')
ON CONFLICT (code) DO NOTHING;

INSERT INTO permissions (code) VALUES
  ('product.view'), ('product.edit'), ('product.price.update'), ('product.visibility.manage'),
  ('category.manage'), ('company.view'), ('company.manage'), ('store.manage'),
  ('store_password.manage'), ('order.view'), ('order.accept'), ('order.reject'),
  ('order.status.change'), ('inventory.manage'), ('report.view'), ('stats.view'),
  ('staff.manage'), ('pricing.manage'), ('crm.manage'), ('message.send'),
  ('banner.manage'), ('backup.manage'), ('audit.view'), ('session.manage'),
  ('admin.manage_roles'), ('region.manage'), ('subscription.manage')
ON CONFLICT (code) DO NOTHING;

-- Super Admin: hamma ruxsat
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE r.code = 'super_admin'
ON CONFLICT DO NOTHING;

-- Firma egasi: admin, hudud, backup, audit, xabar ruxsatlarisiz
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = ANY (ARRAY[
  'product.view','product.edit','product.price.update','product.visibility.manage','category.manage',
  'company.view','company.manage','store.manage','order.view','order.accept','order.reject',
  'order.status.change','inventory.manage','report.view','stats.view','staff.manage','pricing.manage','crm.manage'])
WHERE r.code = 'company_owner'
ON CONFLICT DO NOTHING;

-- Do'kon egasi: do'kon ichki ishi, maxfiy kabinet paroli (§13)
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = ANY (ARRAY[
  'store.manage','store_password.manage','product.view','product.visibility.manage','pricing.manage',
  'order.view','order.accept','order.reject','order.status.change','inventory.manage',
  'report.view','stats.view','staff.manage'])
WHERE r.code = 'store_owner'
ON CONFLICT DO NOTHING;

-- Menejer va yordamchi: minimal (§41.8 DEFAULT)
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = ANY (ARRAY[
  'product.view','order.view','order.accept','order.reject','order.status.change','inventory.manage','report.view'])
WHERE r.code = 'manager'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = ANY (ARRAY['product.view','order.view'])
WHERE r.code = 'assistant'
ON CONFLICT DO NOTHING;
-- super_admin_assistant: default bo'sh. Ruxsat faqat grant orqali (§9).

-- Individual ruxsat berish (scope bilan)
CREATE TABLE user_permission_grants (
  id            bigserial PRIMARY KEY,
  user_id       bigint NOT NULL REFERENCES users(id),
  permission_id integer NOT NULL REFERENCES permissions(id),
  scope_type    text NOT NULL CHECK (scope_type IN ('global','company','store','region')),
  scope_id      bigint,
  granted_by    bigint REFERENCES users(id),
  valid_until   timestamptz,
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope_type = 'global') = (scope_id IS NULL))
);
CREATE UNIQUE INDEX user_grants_active_uniq
  ON user_permission_grants (user_id, permission_id, scope_type, COALESCE(scope_id, 0))
  WHERE revoked_at IS NULL;

-- §41.3–§41.5: mahsulot, kategoriya, do'konchi ko'rinishi
ALTER TABLE products
  ALTER COLUMN status SET DEFAULT 'hidden',
  ALTER COLUMN owner_company_id DROP NOT NULL;   -- NULL = Super Admin katalogi

ALTER TABLE categories ADD COLUMN visible_by_default boolean NOT NULL DEFAULT false;

ALTER TABLE company_products
  ALTER COLUMN is_visible SET DEFAULT false,
  ADD COLUMN approved_by_super_admin boolean NOT NULL DEFAULT false,
  ADD COLUMN approved_by bigint REFERENCES users(id),
  ADD COLUMN approved_at timestamptz;

CREATE TABLE company_category_rules (
  company_id  bigint NOT NULL REFERENCES companies(id),
  category_id bigint NOT NULL REFERENCES categories(id),
  is_visible  boolean NOT NULL DEFAULT false,
  set_by      bigint REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, category_id)
);

-- Do'konchi darajasidagi qoida. Yo'q bo'lsa firma siyosati meros bo'ladi (§41.4 DEFAULT).
CREATE TABLE store_product_rules (
  store_id   bigint NOT NULL REFERENCES stores(id),
  product_id bigint NOT NULL REFERENCES products(id),
  is_visible boolean NOT NULL,
  set_by     bigint REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, product_id)
);

-- Hududiy qoida (§41.5). Tuman qoidasi viloyat ruxsatisiz ishlamaydi (app va view tekshiradi).
CREATE TABLE product_area_rules (
  id                 bigserial PRIMARY KEY,
  company_id         bigint NOT NULL REFERENCES companies(id),
  product_id         bigint NOT NULL REFERENCES products(id),
  region_id          bigint REFERENCES regions(id),
  district_id        bigint REFERENCES districts(id),
  is_allowed         boolean NOT NULL,
  set_by             bigint REFERENCES users(id),
  set_by_super_admin boolean NOT NULL DEFAULT false,
  valid_until        timestamptz,              -- §41 muddati tugagan qoida avtomatik bekor
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (region_id IS NOT NULL OR district_id IS NOT NULL)
);
CREATE UNIQUE INDEX product_area_rules_active_uniq
  ON product_area_rules (company_id, product_id, COALESCE(region_id, 0), COALESCE(district_id, 0))
  WHERE valid_until IS NULL;

-- §41.10: Super Admin taqiqi — eng yuqori ustuvorlik (1–2-qadam)
CREATE TABLE super_admin_blocks (
  id          bigserial PRIMARY KEY,
  target_type text NOT NULL CHECK (target_type IN
                ('company','product','category','store','region','district','service','store_product')),
  target_id   bigint NOT NULL,
  company_id  bigint REFERENCES companies(id),
  store_id    bigint REFERENCES stores(id),
  reason      text,
  created_by  bigint NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz
);
CREATE UNIQUE INDEX super_admin_blocks_active_uniq
  ON super_admin_blocks (target_type, target_id, COALESCE(company_id, 0), COALESCE(store_id, 0))
  WHERE released_at IS NULL;

-- §13: do'kon parollari. Maxfiy kabinet va ochiq iste'molchi paroli ikki xil.
ALTER TABLE store_access_passwords
  ADD COLUMN kind       text NOT NULL DEFAULT 'private_cabinet'
                          CHECK (kind IN ('private_cabinet','public_customer')),
  ADD COLUMN set_by     bigint REFERENCES users(id),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX store_pw_one_active
  ON store_access_passwords (store_id, kind) WHERE is_active;

-- Ochiq parolni faqat Super Admin belgilaydi (§13.2)
CREATE OR REPLACE FUNCTION store_pw_public_only_super_admin() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'public_customer' AND NOT EXISTS (
       SELECT 1 FROM users WHERE id = NEW.set_by AND is_super_admin) THEN
    RAISE EXCEPTION 'ochiq do''kon parolini faqat Super Admin belgilaydi';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER store_pw_guard
  BEFORE INSERT OR UPDATE ON store_access_passwords
  FOR EACH ROW EXECUTE FUNCTION store_pw_public_only_super_admin();

-- Brute-force cheklovi uchun urinishlar jurnali (§4, §13)
CREATE TABLE store_password_attempts (
  id         bigserial PRIMARY KEY,
  store_id   bigint NOT NULL REFERENCES stores(id),
  kind       text   NOT NULL,
  ip         inet,
  success    boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX store_pw_attempts_recent ON store_password_attempts (store_id, kind, created_at);

-- Narxda do'kon va kim belgilagani (§43, §25)
ALTER TABLE prices
  ADD COLUMN store_id bigint REFERENCES stores(id),
  ADD COLUMN set_by   bigint REFERENCES users(id);

ALTER TABLE stores ADD COLUMN min_order_amount_note text;  -- FILL: §22 qoidalari bo'yicha izoh kerakmi

-- §41.6: obuna tarifi (narxlar FILL — Super Admin kiritadi)
CREATE TABLE subscription_plans (
  id               smallserial PRIMARY KEY,
  code             text NOT NULL UNIQUE,
  name             text NOT NULL,
  period_months    smallint NOT NULL CHECK (period_months IN (1,3,6,12)),
  price            numeric(14,2),              -- NULL = FILL (Super Admin belgilaydi)
  currency         char(3) NOT NULL DEFAULT 'UZS',
  discount_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  trial_days       integer NOT NULL DEFAULT 0 CHECK (trial_days >= 0),
  is_active        boolean NOT NULL DEFAULT true
);

INSERT INTO subscription_plans (code, name, period_months) VALUES
  ('monthly', 'Oylik', 1),
  ('quarterly', '3 oylik', 3),
  ('semiannual', '6 oylik', 6),
  ('annual', '12 oylik', 12)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE company_subscriptions (
  id         bigserial PRIMARY KEY,
  company_id bigint NOT NULL REFERENCES companies(id),
  plan_id    smallint NOT NULL REFERENCES subscription_plans(id),
  status     text NOT NULL DEFAULT 'inactive'
               CHECK (status IN ('inactive','trial','active','expired','cancelled')),
  starts_at  timestamptz,
  ends_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Bir firmada bir vaqtning o'zida bitta jonli obuna
CREATE UNIQUE INDEX company_one_live_subscription
  ON company_subscriptions (company_id) WHERE status IN ('trial','active');

-- §41.6 B: qo'shimcha xizmatlar
CREATE TABLE services (
  id        smallserial PRIMARY KEY,
  code      text NOT NULL UNIQUE,   -- ads, extended_stats, extended_reports, extra_storage, extra_staff, extra_unit
  name      text NOT NULL,
  price     numeric(14,2),          -- NULL = FILL
  currency  char(3) NOT NULL DEFAULT 'UZS',
  is_active boolean NOT NULL DEFAULT true
);

INSERT INTO services (code, name) VALUES
  ('ads', 'Reklama'),
  ('extended_stats', 'Kengaytirilgan statistika'),
  ('extended_reports', 'Kengaytirilgan hisobotlar'),
  ('extra_storage', 'Qo''shimcha ombor'),
  ('extra_staff', 'Qo''shimcha xodimlar limiti'),
  ('extra_unit', 'Qo''shimcha firma yoki do''kon')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE company_services (
  id          bigserial PRIMARY KEY,
  company_id  bigint NOT NULL REFERENCES companies(id),
  service_id  smallint NOT NULL REFERENCES services(id),
  quantity    integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  status      text NOT NULL DEFAULT 'inactive' CHECK (status IN ('inactive','active','expired')),
  starts_at   timestamptz,
  ends_at     timestamptz,
  granted_by  bigint REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- To'lovlar (obuna va xizmatlar). Tasdiqlanmaguncha pullik funksiya ochilmaydi (§41.6 DEFAULT).
CREATE TABLE subscription_payments (
  id           bigserial PRIMARY KEY,
  company_id   bigint NOT NULL REFERENCES companies(id),
  subscription_id bigint REFERENCES company_subscriptions(id),
  service_id   smallint REFERENCES services(id),
  amount       numeric(14,2) NOT NULL CHECK (amount >= 0),
  currency     char(3) NOT NULL DEFAULT 'UZS',
  provider     text NOT NULL,
  external_id  text,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','refunded')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  paid_at      timestamptz
);

-- §41.7: yordamchi limiti. Bepul limit faqat faol obuna bo'lsa ishlaydi.
CREATE TABLE company_staff_limits (
  company_id         bigint PRIMARY KEY REFERENCES companies(id),
  free_limit         integer NOT NULL DEFAULT 2 CHECK (free_limit >= 0),
  purchased_limit    integer NOT NULL DEFAULT 0 CHECK (purchased_limit >= 0),
  special_limit      integer CHECK (special_limit IS NULL OR special_limit >= 0),  -- Super Admin maxsus limiti
  special_limit_until timestamptz,
  updated_by         bigint REFERENCES users(id),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION company_staff_available(p_company bigint) RETURNS integer
LANGUAGE sql STABLE AS $$
  SELECT
    CASE
      WHEN l.special_limit IS NOT NULL
           AND (l.special_limit_until IS NULL OR l.special_limit_until > now())
        THEN l.special_limit
      ELSE
        CASE WHEN EXISTS (
               SELECT 1 FROM company_subscriptions s
               WHERE s.company_id = p_company AND s.status IN ('trial','active')
                 AND (s.ends_at IS NULL OR s.ends_at > now()))
             THEN COALESCE(l.free_limit, 0) ELSE 0 END
        + COALESCE(l.purchased_limit, 0)
    END
    - (SELECT count(*)::integer FROM employees e
        WHERE e.company_id = p_company AND e.status = 'active')
  FROM (SELECT 1) AS dummy
  LEFT JOIN company_staff_limits l ON l.company_id = p_company
$$;
-- Musbat bo'lsa yangi yordamchi qo'shish mumkin. Qo'shishdan oldin app tranzaksiyada
-- company_staff_limits qatorini SELECT ... FOR UPDATE bilan qulflaydi (parallel so'rov limitni buzmasin).

COMMIT;
