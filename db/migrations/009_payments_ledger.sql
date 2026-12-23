-- 009: 11-bosqich — to'lov va moliya (§25).
-- To'lovlar: naqd va karta (xodim qayd etadi), onlayn (imzolangan webhook — provayder ulanganda).
-- Qaytarish alohida yozuv. Moliyaviy daftar (ledger) faqat qo'shiladi: UPDATE/DELETE taqiqlangan.
BEGIN;

INSERT INTO permissions (code) VALUES ('payment.manage') ON CONFLICT (code) DO NOTHING;
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
 WHERE p.code = 'payment.manage' AND r.code IN ('store_owner', 'manager')
ON CONFLICT DO NOTHING;

ALTER TABLE payments
  ADD COLUMN method  text,
  ADD COLUMN paid_at timestamptz,
  ADD CONSTRAINT payments_status_check CHECK (status IN ('pending', 'paid', 'failed', 'refunded')),
  ADD CONSTRAINT payments_method_check CHECK (method IS NULL OR method IN ('cash', 'card', 'online')),
  ADD CONSTRAINT payments_amount_positive CHECK (amount > 0);

-- Bir provayder hodisasi ikki marta yozilmasin (webhook qayta yuborilganda)
CREATE UNIQUE INDEX payments_provider_external ON payments (provider, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE refunds (
  id          bigserial PRIMARY KEY,
  payment_id  bigint NOT NULL REFERENCES payments(id),
  amount      numeric(14,2) NOT NULL CHECK (amount > 0),
  reason      text NOT NULL,
  actor_id    bigint REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE finance_ledger (
  id          bigserial PRIMARY KEY,
  company_id  bigint NOT NULL REFERENCES companies(id),
  store_id    bigint NOT NULL REFERENCES stores(id),
  kind        text NOT NULL CHECK (kind IN ('sale', 'refund')),
  amount      numeric(14,2) NOT NULL,
  order_id    bigint REFERENCES orders(id),
  payment_id  bigint REFERENCES payments(id),
  refund_id   bigint REFERENCES refunds(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'sale' AND amount > 0) OR (kind = 'refund' AND amount < 0))
);
CREATE INDEX finance_ledger_store ON finance_ledger (store_id, id);
CREATE INDEX finance_ledger_company ON finance_ledger (company_id, id);

CREATE OR REPLACE FUNCTION finance_ledger_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'moliyaviy daftar o''zgartirilmaydi';
END $$;

CREATE TRIGGER finance_ledger_no_update_delete
  BEFORE UPDATE OR DELETE ON finance_ledger
  FOR EACH ROW EXECUTE FUNCTION finance_ledger_immutable();

COMMIT;
