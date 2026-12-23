-- 016 — webhook replay himoyasi: har yuborishda yangi nonce. Takroriy nonce rad etiladi.
-- Eski nonce lar handler tomonidan 2 kundan keyin tozalanadi. Idempotent.
CREATE TABLE IF NOT EXISTS payment_webhook_nonces (
  nonce       text PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_webhook_nonces_created ON payment_webhook_nonces (created_at);
