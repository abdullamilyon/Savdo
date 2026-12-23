-- 008: 10-bosqich — savat va buyurtma (§21–§23).
-- Savatda narx ko'rilgan paytdagi qiymat saqlanadi: o'zgarsa xaridorga ogohlantirish beriladi.
BEGIN;
ALTER TABLE cart_items ADD COLUMN price_seen numeric(14,2);
COMMIT;
