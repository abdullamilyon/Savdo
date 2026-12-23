-- 007: 9-bosqich — mahsulot va ombor (§19, §20).
-- Ombor firma darajasida yoqiladi/o'chiriladi. Harakatlar tarixi o'zgartirilmaydi (append-only).
BEGIN;

ALTER TABLE companies ADD COLUMN inventory_enabled boolean NOT NULL DEFAULT false;

-- Ombor o'chiq firmalar uchun mavjudlik (available); ombor yoqiq bo'lsa qoldiq (qty) asos
ALTER TABLE inventory
  ADD COLUMN available boolean NOT NULL DEFAULT true,
  ADD COLUMN min_qty   integer NOT NULL DEFAULT 0 CHECK (min_qty >= 0);

CREATE TABLE inventory_movements (
  id            bigserial PRIMARY KEY,
  store_id      bigint NOT NULL REFERENCES stores(id),
  variant_id    bigint NOT NULL REFERENCES product_variants(id),
  kind          text NOT NULL CHECK (kind IN ('in', 'out', 'adjust', 'order')),
  qty_delta     integer NOT NULL CHECK (qty_delta <> 0),
  balance_after integer NOT NULL CHECK (balance_after >= 0),
  reason        text,
  order_id      bigint REFERENCES orders(id),
  actor_id      bigint REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_movements_key ON inventory_movements (store_id, variant_id, id);

CREATE OR REPLACE FUNCTION inventory_movements_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ombor harakatlar tarixi o''zgartirilmaydi';
END $$;

CREATE TRIGGER inventory_movements_no_update_delete
  BEFORE UPDATE OR DELETE ON inventory_movements
  FOR EACH ROW EXECUTE FUNCTION inventory_movements_immutable();

-- Firma o'z mahsulotiga qo'shimcha rasm yuklay oladimi (§18.5, §19): Super Admin ruxsat beradi
ALTER TABLE company_products ADD COLUMN can_add_images boolean NOT NULL DEFAULT false;
ALTER TABLE product_images ADD COLUMN company_id bigint REFERENCES companies(id);

COMMIT;
