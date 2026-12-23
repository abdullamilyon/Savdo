-- 006: 8-bosqich — iste'molchi interfeysi (§15–§18).
-- Mahsulot birligi, kategoriya tartibi va rangi, mahsulot rasmlari galereyasi.
BEGIN;

ALTER TABLE products ADD COLUMN unit text NOT NULL DEFAULT 'dona';

ALTER TABLE categories
  ADD COLUMN sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN color      text CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$'),
  ADD COLUMN icon_url   text CHECK (icon_url IS NULL OR icon_url ~ '^https://'),
  ADD COLUMN image_url  text CHECK (image_url IS NULL OR image_url ~ '^https://');

-- Rasmlar: HTTPS URL. Fayl yuklash (obyekt saqlash) keyingi bosqichda; hozir URL.
CREATE TABLE product_images (
  id          bigserial PRIMARY KEY,
  product_id  bigint NOT NULL REFERENCES products(id),
  variant_id  bigint REFERENCES product_variants(id),
  url         text NOT NULL CHECK (url ~ '^https://'),
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX product_images_product ON product_images (product_id, sort_order);

CREATE INDEX categories_parent_sort ON categories (parent_id, sort_order);

COMMIT;
