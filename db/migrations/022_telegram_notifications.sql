-- 022: Telegram xabarnomalari navbati. Matnda parol bo'lmaydi (ochiq parol Telegram'ga yuborilmaydi).
-- dedupe_key bir hodisa ikki marta navbatga tushmasligi uchun.
CREATE TABLE telegram_notifications (
  id                bigserial PRIMARY KEY,
  recipient_user_id bigint NOT NULL REFERENCES users(id),
  text              text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 3500),
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts          integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error        text,
  dedupe_key        text UNIQUE,
  created_at        timestamptz NOT NULL DEFAULT now(),
  sent_at           timestamptz
);
CREATE INDEX telegram_notifications_pending ON telegram_notifications (status, id);
