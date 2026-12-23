-- 023: yaratish ruxsatlari (checkbox'lar). Hech bir rolga avtomatik berilmaydi: super admin beradi.
-- company.create — global; store.create, product.create, product.delete — firma (company) ichida.
-- Firma tomonidan yaratilgan firma/do'kon/mahsulot 'pending' bo'ladi: super admin tasdiqlaydi.
INSERT INTO permissions (code) VALUES
  ('company.create'), ('store.create'), ('product.create'), ('product.delete')
ON CONFLICT (code) DO NOTHING;
