-- 021: firma rasm qo'shish uchun ruxsat so'raydi; super admin tasdiqlaydi yoki rad etadi.
-- Bir mahsulot uchun bir vaqtda faqat bitta kutilayotgan so'rov bo'lishi mumkin.
CREATE TABLE image_permission_requests (
  id            bigserial PRIMARY KEY,
  company_id    bigint NOT NULL REFERENCES companies(id),
  product_id    bigint NOT NULL REFERENCES products(id),
  requested_by  bigint NOT NULL REFERENCES users(id) DEFAULT current_actor_id(),
  reason        text CHECK (reason IS NULL OR char_length(reason) <= 500),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by    bigint REFERENCES users(id),
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX image_permission_requests_one_pending
  ON image_permission_requests (company_id, product_id) WHERE status = 'pending';
CREATE INDEX image_permission_requests_status ON image_permission_requests (status, created_at);
