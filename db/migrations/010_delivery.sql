-- 010: 12-bosqich — yetkazib berish (§26).
-- Do'kon o'z shartlarini belgilaydi (narx, muddat, hudud, olib ketish). Kuryer — do'kon xodimi, 'delivery.handle' ruxsati bilan.
BEGIN;

ALTER TABLE stores
  ADD COLUMN delivery_enabled        boolean NOT NULL DEFAULT true,
  ADD COLUMN pickup_enabled          boolean NOT NULL DEFAULT true,
  ADD COLUMN delivery_fee            numeric(14,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  ADD COLUMN delivery_eta_minutes    integer NOT NULL DEFAULT 60 CHECK (delivery_eta_minutes BETWEEN 5 AND 1440),
  ADD COLUMN free_delivery_threshold numeric(14,2) CHECK (free_delivery_threshold IS NULL OR free_delivery_threshold >= 0);

INSERT INTO permissions (code) VALUES ('delivery.manage'), ('delivery.handle') ON CONFLICT (code) DO NOTHING;
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
 WHERE p.code IN ('delivery.manage', 'delivery.handle') AND r.code IN ('store_owner', 'manager')
ON CONFLICT DO NOTHING;

ALTER TABLE deliveries
  ADD COLUMN method           text NOT NULL DEFAULT 'pickup',
  ADD COLUMN fee              numeric(14,2) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  ADD COLUMN eta_minutes      integer,
  ADD COLUMN district_id      bigint REFERENCES districts(id),
  ADD COLUMN courier_user_id  bigint REFERENCES users(id),
  ADD COLUMN assigned_at      timestamptz,
  ADD COLUMN picked_up_at     timestamptz,
  ADD COLUMN delivered_at     timestamptz,
  ADD COLUMN failed_reason    text,
  ADD COLUMN created_at       timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT deliveries_method_check CHECK (method IN ('delivery', 'pickup')),
  ADD CONSTRAINT deliveries_status_check CHECK (status IN ('pending', 'assigned', 'ready', 'picked_up', 'delivered', 'failed', 'cancelled'));

CREATE UNIQUE INDEX deliveries_one_per_order ON deliveries (order_id);
CREATE INDEX deliveries_status ON deliveries (status, id);

COMMIT;
