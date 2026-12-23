-- 015 — payments.external_id global unique (provayder ID bir marta). NULL ruxsat (naqd to'lovlarda yo'q).
-- Mavjud takroriy qiymat bo'lsa migratsiya to'xtaydi: qo'lda tuzatilgandan keyin qayta ishga tushiring.
-- Idempotent.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM payments WHERE external_id IS NOT NULL
    GROUP BY external_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'payments.external_id da takroriy qiymatlar bor; avval ularni tuzating (015)';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS payments_external_id_uniq
  ON payments (external_id) WHERE external_id IS NOT NULL;
