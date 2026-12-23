-- 013 — §3.1 CRM integratsiya qatlami (asosiy jadvallar).
-- Vendor endpoint/maydon ma'lumotlari bu yerda yo'q: ular adapterlarda // FILL bilan belgilanadi.
-- Idempotent: qayta qo'llanganda xato bermaydi.

-- crm_connections 001_init.sql da bor (credentials_enc, status='inactive'). 001 tahrirlanmaydi:
-- faqat qo'shimcha ustun va cheklovlar. Cheklovlar NOT VALID: mavjud qatorlarni tekshirmaydi, faqat yangilarini.
ALTER TABLE crm_connections
  ADD COLUMN IF NOT EXISTS last_error_code text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_connections_type_chk') THEN
    ALTER TABLE crm_connections ADD CONSTRAINT crm_connections_type_chk
      CHECK (crm_type IN ('salesdoctor','smartup','moysklad','iiko','bitrix24','amocrm')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_connections_status_chk') THEN
    ALTER TABLE crm_connections ADD CONSTRAINT crm_connections_status_chk
      CHECK (status IN ('inactive','active','error','disabled')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'crm_connections_owner_chk') THEN
    ALTER TABLE crm_connections ADD CONSTRAINT crm_connections_owner_chk
      CHECK ((company_id IS NULL) <> (store_id IS NULL)) NOT VALID;  -- aniq bitta egasi
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS crm_conn_company_type ON crm_connections (company_id, crm_type) WHERE company_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS crm_conn_store_type   ON crm_connections (store_id, crm_type)   WHERE store_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS crm_entity_map (
  id              bigserial PRIMARY KEY,
  connection_id   bigint NOT NULL REFERENCES crm_connections(id) ON DELETE CASCADE,  -- tenant kaliti
  entity_type     text NOT NULL CHECK (entity_type IN ('product','variant','order','customer')),
  local_id        bigint,
  external_id     text NOT NULL,
  content_hash    text,
  last_synced_at  timestamptz,
  UNIQUE (connection_id, entity_type, external_id)
);

CREATE TABLE IF NOT EXISTS crm_sync_jobs (
  id               bigserial PRIMARY KEY,
  connection_id    bigint NOT NULL REFERENCES crm_connections(id) ON DELETE CASCADE,
  op               text NOT NULL CHECK (op IN ('test_connection','pull_products','pull_stock','pull_prices','pull_orders','pull_customers','push_order','push_order_status')),
  idempotency_key  text NOT NULL UNIQUE,         -- bir buyurtma ikki marta push bo'lmasligi uchun
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  status           text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  attempts         integer NOT NULL DEFAULT 0,
  max_attempts     integer NOT NULL DEFAULT 6,
  run_after        timestamptz NOT NULL DEFAULT now(),
  last_error       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_sync_jobs_due ON crm_sync_jobs (status, run_after);

CREATE TABLE IF NOT EXISTS crm_sync_logs (
  id             bigserial PRIMARY KEY,
  job_id         bigint REFERENCES crm_sync_jobs(id) ON DELETE SET NULL,
  connection_id  bigint NOT NULL REFERENCES crm_connections(id) ON DELETE CASCADE,
  result         text NOT NULL CHECK (result IN ('success','partial','error')),
  attempt        integer NOT NULL,
  error_code     text,
  error_message  text,                            -- kredensialsiz (redact qilingan)
  created_at     timestamptz NOT NULL DEFAULT now()
);
