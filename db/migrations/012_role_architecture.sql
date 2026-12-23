-- 012 — 13-bosqich: rol arxitekturasi, do'kon tasdiqlash, ruxsat tarixi.
-- Dizayn.txt; audit §3.1, §6, §13, §40, §41, §46. Eski migratsiyalar tahrirlanmagan.
-- Hammasi idempotent: qayta ishga tushirilganda xato bermaydi, ma'lumot o'chirmaydi.

-- 1) Rollar: tizim/custom farqi, lokal nomlar
ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS name_uz    text,
  ADD COLUMN IF NOT EXISTS name_ru    text,
  ADD COLUMN IF NOT EXISTS is_system  boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_active  boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS created_by bigint REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- Mavjud rollar (super_admin_assistant, customer ...) va yangi tizim rollari.
-- super_admin_assistant — Dizayn.txt dagi "Super Admin yordamchisi" (005 da allaqachon bor).
INSERT INTO roles (code, name_uz, name_ru, is_system) VALUES
  ('super_admin',           'Super Admin',            'Супер админ',              true),
  ('super_admin_assistant', 'Super Admin yordamchisi','Помощник супер админа',    true),
  ('company_owner',         'Firma egasi',            'Владелец компании',        true),
  ('store_owner',           'Do''kon egasi',          'Владелец магазина',        true),
  ('manager',               'Menejer',                'Менеджер',                 true),
  ('assistant',             'Yordamchi xodim',        'Помощник сотрудника',      true),
  ('customer',              'Iste''molchi',           'Покупатель',               true),
  ('wholesaler',            'Ulgurji firma',          'Оптовая компания',         true),
  ('support',               'Murojaat moderatori',    'Модератор обращений',      true),
  ('finance',               'Moliya',                 'Финансы',                  true),
  ('warehouse',             'Ombor xodimi',           'Складской сотрудник',      true),
  ('dispatcher',            'Yetkazib berish dispetcheri', 'Диспетчер доставки',  true),
  ('marketing',             'Reklama menejeri',       'Менеджер рекламы',         true)
ON CONFLICT (code) DO UPDATE SET
  name_uz = COALESCE(roles.name_uz, EXCLUDED.name_uz),
  name_ru = COALESCE(roles.name_ru, EXCLUDED.name_ru);

-- Tizim rolini o'chirish yoki kodini o'zgartirish taqiqlanadi
CREATE OR REPLACE FUNCTION guard_system_role() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.is_system THEN
    RAISE EXCEPTION 'tizim roli o''chirilmaydi: %', OLD.code;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.is_system AND NEW.code <> OLD.code THEN
    RAISE EXCEPTION 'tizim roli kodi o''zgartirilmaydi: %', OLD.code;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS roles_system_guard ON roles;
CREATE TRIGGER roles_system_guard
  BEFORE UPDATE OR DELETE ON roles
  FOR EACH ROW EXECUTE FUNCTION guard_system_role();

-- 2) Ruxsatlar: modul va harakat (matritsa va menyu uchun)
ALTER TABLE permissions
  ADD COLUMN IF NOT EXISTS module text,
  ADD COLUMN IF NOT EXISTS action text;

INSERT INTO permissions (code) VALUES
  ('store.view'), ('store.approve'),
  ('store.assortment.request'), ('store.assortment.decide'),
  ('staff.view'), ('report.export'), ('product.export'), ('order.export'),
  ('inventory.export'), ('payment.export'),
  ('order.partial_cancel'), ('delivery.assign'), ('warehouse.count'),
  ('complaint.manage'),
  ('ad.create'), ('ad.edit'), ('ad.pause'), ('ad.stats.view')
ON CONFLICT (code) DO NOTHING;

-- Barcha ruxsatlar uchun module/action (code = module.action; ko'p nuqtali action qo'llab-quvvatlanadi)
UPDATE permissions
   SET module = split_part(code, '.', 1),
       action = substring(code FROM length(split_part(code, '.', 1)) + 2)
 WHERE (module IS NULL OR action IS NULL) AND code LIKE '%.%';

-- 3) Rol-ruxsat taqsimoti (yangi rollar va do'kon/firma egalari uchun qo'shimchalar)
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM (VALUES
    ('company_owner', 'store.approve'),
    ('company_owner', 'store.assortment.decide'),
    ('company_owner', 'staff.view'),
    ('company_owner', 'report.export'),
    ('company_owner', 'product.export'),
    ('company_owner', 'order.export'),
    ('company_owner', 'inventory.export'),
    ('company_owner', 'payment.export'),
    ('company_owner', 'ad.create'), ('company_owner', 'ad.edit'),
    ('company_owner', 'ad.pause'), ('company_owner', 'ad.stats.view'),
    ('store_owner', 'store.view'),
    ('store_owner', 'store.assortment.request'),
    ('store_owner', 'delivery.assign'),
    ('store_owner', 'order.partial_cancel'),
    ('store_owner', 'staff.view'),
    ('store_owner', 'report.export'),
    ('store_owner', 'order.export'),
    ('store_owner', 'inventory.export'),
    ('store_owner', 'payment.export'),
    ('manager', 'store.view'),
    ('manager', 'store.assortment.request'),
    ('manager', 'order.partial_cancel'),
    ('wholesaler', 'product.view'),
    ('wholesaler', 'product.price.update'),
    ('wholesaler', 'order.view'),
    ('wholesaler', 'order.status.change'),
    ('wholesaler', 'report.view'),
    ('wholesaler', 'report.export'),
    ('wholesaler', 'store.view'),
    ('support', 'order.view'),
    ('support', 'company.view'),
    ('support', 'store.view'),
    ('support', 'complaint.manage'),
    ('finance', 'payment.manage'),
    ('finance', 'payment.export'),
    ('finance', 'report.view'),
    ('finance', 'report.export'),
    ('warehouse', 'inventory.manage'),
    ('warehouse', 'inventory.export'),
    ('warehouse', 'warehouse.count'),
    ('dispatcher', 'delivery.handle'),
    ('dispatcher', 'delivery.assign'),
    ('dispatcher', 'order.view'),
    ('marketing', 'ad.create'), ('marketing', 'ad.edit'),
    ('marketing', 'ad.pause'), ('marketing', 'ad.stats.view')
  ) AS x(role_code, perm)
  JOIN roles r ON r.code = x.role_code
  JOIN permissions p ON p.code = x.perm
ON CONFLICT DO NOTHING;

-- 4) Do'kon tasdiqlash oqimi
-- Parol bir marta ko'rsatiladi; saqlanmaydi (faqat hash). Muddati o'tsa yoki ko'rilsa — yopiladi.
CREATE TABLE IF NOT EXISTS store_password_reveals (
  store_id     bigint PRIMARY KEY REFERENCES stores(id),
  user_id      bigint NOT NULL REFERENCES users(id),
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz,
  created_by   bigint NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Do'kon mahsulotni firma katalogidan so'raydi, firma qaror qiladi (§46.11.2)
CREATE TABLE IF NOT EXISTS store_assortment_requests (
  id            bigserial PRIMARY KEY,
  company_id    bigint NOT NULL REFERENCES companies(id),
  store_id      bigint NOT NULL REFERENCES stores(id),
  product_id    bigint NOT NULL REFERENCES products(id),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  requested_by  bigint NOT NULL REFERENCES users(id),
  decided_by    bigint REFERENCES users(id),
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, product_id)
);

-- 5) Rol o'zgarishi tarixi (append-only, §40.14, §41.10)
CREATE TABLE IF NOT EXISTS role_change_history (
  id            bigserial PRIMARY KEY,
  role_id       smallint,                 -- FK yo'q: rol o'chirilgandan keyin ham tarix saqlanadi
  role_code     text NOT NULL,
  change_type   text NOT NULL CHECK (change_type IN
                  ('role_created','role_permissions_changed','role_deleted')),
  before_value  jsonb,
  after_value   jsonb,
  reason        text,
  actor_id      bigint NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION role_history_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'role_change_history o''zgartirilmaydi va o''chirilmaydi';
END $$;

DROP TRIGGER IF EXISTS role_change_history_no_update ON role_change_history;
CREATE TRIGGER role_change_history_no_update
  BEFORE UPDATE OR DELETE ON role_change_history
  FOR EACH ROW EXECUTE FUNCTION role_history_immutable();
