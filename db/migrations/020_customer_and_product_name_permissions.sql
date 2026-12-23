-- 020: iste'molchi ruxsatlari (customer roli orqali, spec §6) va do'konda mahsulot nomini o'zgartirish.
-- Mavjud xulq saqlanadi: iste'molchi hozir hammasini ko'radi, shuning uchun barcha ruxsatlar customer roliga beriladi.
-- Do'kon nomi firma katalogiga tegmaydi: alohida jadvalda (store_product_names), do'konning o'zida ko'rinadi.
INSERT INTO permissions (code) VALUES
  ('customer.catalog.view'), ('customer.price.view'), ('customer.search'), ('customer.category.view'),
  ('product.name.edit')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
 WHERE r.code = 'customer' AND p.code IN ('customer.catalog.view', 'customer.price.view', 'customer.search', 'customer.category.view')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
 WHERE r.code = 'store_owner' AND p.code = 'product.name.edit'
ON CONFLICT DO NOTHING;

CREATE TABLE store_product_names (
  store_id    bigint NOT NULL REFERENCES stores(id),
  product_id  bigint NOT NULL REFERENCES products(id),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  set_by      bigint REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, product_id)
);
