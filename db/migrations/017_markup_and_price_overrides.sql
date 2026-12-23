-- 017: 20% ustama (markup), do'kon qo'lda iste'molchi narxi, narx o'zgarishi tarixi.
-- Mavjud jadvallar va ma'lumotlar o'zgarmaydi. Qoida: baza narx (prices.base) firma kiritadi;
-- iste'molchi narxi = baza * (100 + markup_percent) / 100 — hisoblanadi, saqlanmaydi.
-- Do'kon qo'lda kiritgan narx (store_price_overrides) ustama va chegirmadan ustun turadi,
-- ustama o'zgarganda u o'zgarmaydi (qo'lda belgilangan narx saqlanadi).

ALTER TABLE companies
  ADD COLUMN markup_percent numeric(5,2) NOT NULL DEFAULT 20
    CHECK (markup_percent >= 0 AND markup_percent <= 500);

CREATE TABLE store_price_overrides (
  store_id    bigint NOT NULL REFERENCES stores(id),
  variant_id  bigint NOT NULL REFERENCES product_variants(id),
  company_id  bigint NOT NULL REFERENCES companies(id),
  amount      numeric(14,2) NOT NULL CHECK (amount >= 0),
  set_by      bigint REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, variant_id)
);

CREATE TABLE price_change_history (
  id          bigserial PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('base', 'markup', 'consumer_override', 'consumer_override_clear')),
  company_id  bigint NOT NULL REFERENCES companies(id),
  store_id    bigint REFERENCES stores(id),
  variant_id  bigint REFERENCES product_variants(id),
  old_value   numeric(14,2),
  new_value   numeric(14,2),
  actor_id    bigint DEFAULT current_actor_id() REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX price_change_history_company ON price_change_history (company_id, created_at);

CREATE OR REPLACE FUNCTION price_change_history_no_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'price_change_history o''zgartirilmaydi va o''chirilmaydi';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER price_change_history_no_update BEFORE UPDATE OR DELETE ON price_change_history
  FOR EACH ROW EXECUTE FUNCTION price_change_history_no_change();
