-- 014 — CRM: vendordan kelgan yangi mahsulotlar tasdiq navbatida (audit §3.1: katalogga to'g'ridan-to'g'ri yozilmaydi).
-- Idempotent.
CREATE TABLE IF NOT EXISTS crm_product_proposals (
  id             bigserial PRIMARY KEY,
  connection_id  bigint NOT NULL REFERENCES crm_connections(id) ON DELETE CASCADE,
  external_id    text NOT NULL,
  name           text NOT NULL,
  payload        jsonb NOT NULL DEFAULT '{}'::jsonb,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by     bigint REFERENCES users(id),
  decided_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_id, external_id)
);
