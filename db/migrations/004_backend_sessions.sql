-- 004: backend sessiyasi. Token ochiq saqlanmaydi, faqat sha256 xeshi.
BEGIN;
ALTER TABLE sessions ADD COLUMN token_hash text;
CREATE UNIQUE INDEX sessions_token_hash_uniq ON sessions (token_hash) WHERE token_hash IS NOT NULL;
COMMIT;
