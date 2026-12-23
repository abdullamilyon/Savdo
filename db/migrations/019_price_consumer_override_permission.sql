-- 019: "Iste'molchi narxini qo'lda o'zgartirish" alohida ruxsat (spec §6).
-- Mavjud pricing.manage ruxsati bor rollarga avtomatik beriladi — hech kimning huquqi kamaymaydi.
-- Mavjud ma'lumotlar o'zgarmaydi.
INSERT INTO permissions (code) VALUES ('price.consumer.override') ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT rp.role_id, np.id
  FROM role_permissions rp
  JOIN permissions op ON op.id = rp.permission_id AND op.code = 'pricing.manage'
  CROSS JOIN permissions np
 WHERE np.code = 'price.consumer.override'
ON CONFLICT DO NOTHING;
