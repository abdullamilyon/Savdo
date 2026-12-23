-- 011: 13-bosqich — lokatsiya va xarita (§27), Super Admin xabarlari (§28).
-- "O'qildi" Telegram tomonidan bot uchun kuzatilmaydi: xabardagi tasdiqlash tugmasi bosilganda belgilanadi.
BEGIN;

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS phone   text,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS lat     numeric(9,6) CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  ADD COLUMN IF NOT EXISTS lng     numeric(9,6) CHECK (lng IS NULL OR lng BETWEEN -180 AND 180);

ALTER TABLE stores
  ADD COLUMN IF NOT EXISTS phone      text,
  ADD COLUMN IF NOT EXISTS address    text,
  ADD COLUMN IF NOT EXISTS store_type text NOT NULL DEFAULT 'boshqa'
    CHECK (store_type IN ('oziq_ovqat', 'kiyim', 'qurilish', 'boshqa'));

CREATE TABLE broadcasts (
  id              bigserial PRIMARY KEY,
  kind            text NOT NULL CHECK (kind IN ('text', 'image', 'important', 'promo', 'technical')),
  title           text,
  body            text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 3500),
  image_url       text CHECK (image_url IS NULL OR image_url ~ '^https://'),
  audience_type   text NOT NULL,
  audience_detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  recipient_count integer NOT NULL DEFAULT 0,
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sending', 'done')),
  created_by      bigint REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz
);

CREATE TABLE broadcast_recipients (
  id          bigserial PRIMARY KEY,
  broadcast_id bigint NOT NULL REFERENCES broadcasts(id),
  user_id     bigint NOT NULL REFERENCES users(id),
  telegram_id bigint NOT NULL,
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  error       text,
  ack_hash    text UNIQUE,
  sent_at     timestamptz,
  read_at     timestamptz,
  UNIQUE (broadcast_id, user_id)
);
CREATE INDEX broadcast_recipients_queue ON broadcast_recipients (broadcast_id, status);

COMMIT;
