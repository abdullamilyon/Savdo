-- 001_init.sql — 1-bosqich. Asosiy modullar skeleti. Keyingi migratsiyalar ustiga qo'shiladi.
-- Talab: har jadvalda izolyatsiya uchun company_id/store_id, audit append-only.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Hududlar
CREATE TABLE countries (
  id           bigserial PRIMARY KEY,
  code         char(2) NOT NULL UNIQUE,
  name         text    NOT NULL,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE regions (
  id           bigserial PRIMARY KEY,
  country_id   bigint NOT NULL REFERENCES countries(id),
  name         text   NOT NULL,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (country_id, name)
);

-- Foydalanuvchilar, rollar, ruxsatlar
CREATE TABLE users (
  id               bigserial PRIMARY KEY,
  telegram_id      bigint UNIQUE,
  full_name        text,
  phone            text,
  region_id        bigint REFERENCES regions(id),
  status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','active','blocked','rejected')),
  is_super_admin   boolean NOT NULL DEFAULT false,
  totp_secret_enc  bytea,                 -- shifrlangan, server tomonida
  password_hash    text,                  -- Super Admin mustaqil kirishi
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE roles (
  id    smallserial PRIMARY KEY,
  code  text NOT NULL UNIQUE
);

CREATE TABLE permissions (
  id    serial PRIMARY KEY,
  code  text NOT NULL UNIQUE          -- masalan: product.price.update
);

CREATE TABLE role_permissions (
  role_id       smallint NOT NULL REFERENCES roles(id),
  permission_id int      NOT NULL REFERENCES permissions(id),
  PRIMARY KEY (role_id, permission_id)
);

-- scope: global | company | store | region
CREATE TABLE user_roles (
  id          bigserial PRIMARY KEY,
  user_id     bigint   NOT NULL REFERENCES users(id),
  role_id     smallint NOT NULL REFERENCES roles(id),
  scope_type  text     NOT NULL CHECK (scope_type IN ('global','company','store','region')),
  scope_id    bigint,
  granted_by  bigint   REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope_type = 'global') = (scope_id IS NULL))
);

CREATE TABLE user_organizations (
  user_id     bigint NOT NULL REFERENCES users(id),
  company_id  bigint,                      -- FK keyin, companies yaratilgach
  PRIMARY KEY (user_id, company_id)
);

-- Firmalar, do'konlar, xodimlar
CREATE TABLE companies (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  owner_id    bigint NOT NULL REFERENCES users(id),
  region_id   bigint REFERENCES regions(id),
  status      text NOT NULL DEFAULT 'active'
                CHECK (status IN ('active','blocked','deleted')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE user_organizations
  ADD CONSTRAINT user_org_company_fk FOREIGN KEY (company_id) REFERENCES companies(id);

CREATE TABLE stores (
  id          bigserial PRIMARY KEY,
  company_id  bigint NOT NULL REFERENCES companies(id),
  name        text   NOT NULL,
  region_id   bigint REFERENCES regions(id),
  lat         numeric(9,6),
  lng         numeric(9,6),
  min_order_amount numeric(14,2) NOT NULL DEFAULT 0,   -- §22
  status      text NOT NULL DEFAULT 'active'
                CHECK (status IN ('active','blocked','deleted')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE employees (
  id          bigserial PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users(id),
  company_id  bigint REFERENCES companies(id),
  store_id    bigint REFERENCES stores(id),
  position    text,
  status      text NOT NULL DEFAULT 'active',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE store_access_passwords (
  id            bigserial PRIMARY KEY,
  store_id      bigint NOT NULL REFERENCES stores(id),
  password_hash text   NOT NULL,           -- hash, ochiq matn emas
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Katalog
CREATE TABLE categories (
  id          bigserial PRIMARY KEY,
  parent_id   bigint REFERENCES categories(id),
  name        text NOT NULL,
  is_active   boolean NOT NULL DEFAULT true
);

CREATE TABLE products (
  id           bigserial PRIMARY KEY,
  category_id  bigint REFERENCES categories(id),
  owner_company_id bigint NOT NULL REFERENCES companies(id),
  name         text NOT NULL,
  description  text,
  status       text NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active','hidden','deleted')),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE product_variants (
  id          bigserial PRIMARY KEY,
  product_id  bigint NOT NULL REFERENCES products(id),
  sku         text,
  attributes  jsonb  NOT NULL DEFAULT '{}'::jsonb
);

-- Firma mahsuloti (kim qaysi mahsulotni sotadi)
CREATE TABLE company_products (
  company_id  bigint NOT NULL REFERENCES companies(id),
  product_id  bigint NOT NULL REFERENCES products(id),
  is_visible  boolean NOT NULL DEFAULT true,
  PRIMARY KEY (company_id, product_id)
);

-- Narx va chegirma
CREATE TABLE prices (
  id          bigserial PRIMARY KEY,
  variant_id  bigint NOT NULL REFERENCES product_variants(id),
  company_id  bigint REFERENCES companies(id),
  price_type  text NOT NULL DEFAULT 'base'
                CHECK (price_type IN ('base','store_access','wholesale')),
  amount      numeric(14,2) NOT NULL CHECK (amount >= 0),
  currency    char(3) NOT NULL DEFAULT 'UZS',
  valid_from  timestamptz NOT NULL DEFAULT now(),
  valid_to    timestamptz
);

CREATE TABLE discounts (
  id          bigserial PRIMARY KEY,
  company_id  bigint REFERENCES companies(id),
  store_id    bigint REFERENCES stores(id),
  product_id  bigint REFERENCES products(id),
  percent     numeric(5,2) CHECK (percent >= 0 AND percent <= 100),
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz
);

-- Ombor
CREATE TABLE inventory (
  id          bigserial PRIMARY KEY,
  store_id    bigint NOT NULL REFERENCES stores(id),
  variant_id  bigint NOT NULL REFERENCES product_variants(id),
  qty         integer NOT NULL DEFAULT 0 CHECK (qty >= 0),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (store_id, variant_id)
);

-- Savat va buyurtma
CREATE TABLE carts (
  id          bigserial PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users(id),
  store_id    bigint NOT NULL REFERENCES stores(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, store_id)
);

CREATE TABLE cart_items (
  cart_id     bigint NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  variant_id  bigint NOT NULL REFERENCES product_variants(id),
  qty         integer NOT NULL CHECK (qty > 0),
  PRIMARY KEY (cart_id, variant_id)
);

CREATE TABLE orders (
  id               bigserial PRIMARY KEY,
  user_id          bigint NOT NULL REFERENCES users(id),
  store_id         bigint NOT NULL REFERENCES stores(id),
  status           text NOT NULL DEFAULT 'new',
  total_amount     numeric(14,2) NOT NULL DEFAULT 0,
  idempotency_key  text UNIQUE,            -- CRM va qayta yuborish uchun
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE order_items (
  order_id     bigint NOT NULL REFERENCES orders(id),
  variant_id   bigint NOT NULL REFERENCES product_variants(id),
  qty          integer NOT NULL CHECK (qty > 0),
  unit_price   numeric(14,2) NOT NULL,     -- buyurtma paytidagi narx (snapshot)
  PRIMARY KEY (order_id, variant_id)
);

CREATE TABLE payments (
  id          bigserial PRIMARY KEY,
  order_id    bigint NOT NULL REFERENCES orders(id),
  provider    text NOT NULL,
  amount      numeric(14,2) NOT NULL,
  status      text NOT NULL,
  external_id text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE deliveries (
  id          bigserial PRIMARY KEY,
  order_id    bigint NOT NULL REFERENCES orders(id),
  status      text NOT NULL DEFAULT 'pending',
  address     text,
  lat         numeric(9,6),
  lng         numeric(9,6)
);

-- Lokatsiya, xabar, sharh, shikoyat
CREATE TABLE locations (
  id          bigserial PRIMARY KEY,
  owner_type  text NOT NULL,               -- company | store | user
  owner_id    bigint NOT NULL,
  lat         numeric(9,6) NOT NULL,
  lng         numeric(9,6) NOT NULL
);

CREATE TABLE notifications (
  id          bigserial PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users(id),
  kind        text NOT NULL,
  body        text NOT NULL,
  is_read     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE messages (
  id           bigserial PRIMARY KEY,
  sender_id    bigint NOT NULL REFERENCES users(id),
  audience     text NOT NULL CHECK (audience IN ('all','region','users')),
  body         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reviews (
  id          bigserial PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users(id),
  store_id    bigint REFERENCES stores(id),
  product_id  bigint REFERENCES products(id),
  rating      smallint CHECK (rating BETWEEN 1 AND 5),
  body        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE complaints (
  id          bigserial PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users(id),
  target_type text NOT NULL,
  target_id   bigint,
  body        text NOT NULL,
  status      text NOT NULL DEFAULT 'open',
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Sessiyalar
CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      bigint NOT NULL REFERENCES users(id),
  device_hash  text,
  ip           inet,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);

-- Audit log: faqat qo'shiladi
CREATE TABLE audit_logs (
  id            bigserial PRIMARY KEY,
  actor_id      bigint,
  session_id    uuid,
  action        text NOT NULL,
  object_type   text NOT NULL,
  object_id     text,
  old_value     jsonb,
  new_value     jsonb,
  success       boolean NOT NULL,
  prev_hash     text,                      -- tamper-evident zanjir
  row_hash      text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs o''zgartirilmaydi va o''chirilmaydi';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();

-- Backup yozuvlari (fayllarning o'zi object storage'da)
CREATE TABLE backups (
  id           bigserial PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('daily','pre_change','manual')),
  storage_key  text NOT NULL,
  sha256       text NOT NULL,
  encrypted    boolean NOT NULL DEFAULT true,
  verified_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Tizim sozlamalari (favqulodda bloklash va h.k.)
CREATE TABLE system_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_by  bigint REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO system_settings (key, value) VALUES ('emergency_lock', '{"enabled": false}');

-- CRM ulanishlari (shifrlangan kredensiallar)
CREATE TABLE crm_connections (
  id              bigserial PRIMARY KEY,
  company_id      bigint REFERENCES companies(id),
  store_id        bigint REFERENCES stores(id),
  crm_type        text NOT NULL,           -- salesdoctor | smartup | moysklad | iiko | bitrix24 | amocrm
  status          text NOT NULL DEFAULT 'inactive',
  last_sync_at    timestamptz,
  credentials_enc bytea,                   -- server-side shifrlash
  CHECK (company_id IS NOT NULL OR store_id IS NOT NULL)
);

COMMIT;
