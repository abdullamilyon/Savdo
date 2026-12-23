// Rasm ruxsati oqimi: firma so'raydi (product.edit), super admin tasdiqlaydi/rad etadi (spec §7).
// Tasdiqlansa company_products.can_add_images darhol true bo'ladi.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { requireCan, requireSaMfa, type Auth } from './policy.js';
import { queueNotice, queueToSuperAdmins } from './notify.js';

export function registerImageRequestRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);
  const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

  // Firma: rasm ruxsati so'raydi
  app.post('/companies/:id/products/:pid/image-permission-requests', async (req) => {
    const auth = await who(req);
    const companyId = pid(req);
    const productId = pid(req, 'pid');
    await requireCan(pool, auth, 'product.edit', { companyId });
    const body = z.object({ reason: z.string().trim().max(500).optional() }).parse(req.body ?? {});
    return withActor(pool, auth.userId, async (c) => {
      const cp = await c.query(
        'SELECT can_add_images FROM company_products WHERE company_id = $1 AND product_id = $2 AND approved_by_super_admin',
        [companyId, productId],
      );
      if (!cp.rowCount) throw new HttpError(404, 'mahsulot bu firmaga biriktirilmagan');
      if (cp.rows[0].can_add_images) throw new HttpError(409, 'rasm qo\'shish ruxsati allaqachon bor');
      const pending = await c.query(
        `SELECT id FROM image_permission_requests WHERE company_id = $1 AND product_id = $2 AND status = 'pending'`,
        [companyId, productId],
      );
      if (pending.rowCount) throw new HttpError(409, 'bu mahsulot uchun so\'rov allaqachon kutilmoqda');
      const r = await c.query(
        `INSERT INTO image_permission_requests (company_id, product_id, requested_by, reason)
         VALUES ($1, $2, current_actor_id(), $3) RETURNING id`,
        [companyId, productId, body.reason ?? null],
      );
      await audit(c, { action: 'image_request.create', objectType: 'product', objectId: String(productId), newValue: { companyId }, success: true, sessionId: auth.sessionId });
      const reqId = Number(r.rows[0].id);
      await queueToSuperAdmins(c, `Rasm ruxsati so'rovi #${reqId}: firma #${companyId}, mahsulot #${productId}. Admin panelda ko'rib chiqing.`, `img-req-new:${reqId}`);
      return { id: reqId, status: 'pending' };
    });
  });

  // Firma: o'z so'rovlari holati
  app.get('/companies/:id/image-permission-requests', async (req) => {
    const auth = await who(req);
    const companyId = pid(req);
    await requireCan(pool, auth, 'product.edit', { companyId });
    const r = await pool.query(
      `SELECT id, product_id, reason, status, created_at, decided_at FROM image_permission_requests
        WHERE company_id = $1 ORDER BY id DESC LIMIT 200`,
      [companyId],
    );
    return { requests: r.rows };
  });

  // Super Admin: so'rovlar ro'yxati (kutilayotganlar birinchi)
  app.get('/admin/image-permission-requests', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const q = z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional() }).parse(req.query ?? {});
    const r = await pool.query(
      `SELECT ipr.id, ipr.company_id, co.name AS company_name, ipr.product_id, p.name AS product_name,
              ipr.reason, ipr.status, ipr.created_at, ipr.decided_at
         FROM image_permission_requests ipr
         JOIN companies co ON co.id = ipr.company_id
         JOIN products p ON p.id = ipr.product_id
        WHERE ($1::text IS NULL OR ipr.status = $1)
        ORDER BY (ipr.status = 'pending') DESC, ipr.id DESC LIMIT 500`,
      [q.status ?? null],
    );
    return { requests: r.rows };
  });

  // Super Admin: tasdiqlash yoki rad etish. Tasdiqlansa ruxsat darhol amal qiladi.
  app.post('/admin/image-permission-requests/:id/decision', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const id = pid(req);
    const body = z.object({ approve: z.boolean() }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `UPDATE image_permission_requests SET status = $2, decided_by = current_actor_id(), decided_at = now()
          WHERE id = $1 AND status = 'pending' RETURNING company_id, product_id`,
        [id, body.approve ? 'approved' : 'rejected'],
      );
      if (!r.rowCount) throw new HttpError(409, 'so\'rov topilmadi yoki allaqachon ko\'rib chiqilgan');
      const { company_id: companyId, product_id: productId } = r.rows[0];
      const owner = await c.query('SELECT u.id FROM companies co JOIN users u ON u.id = co.owner_id WHERE co.id = $1', [companyId]);
      if (owner.rowCount) await queueNotice(c, Number(owner.rows[0].id), `Rasm ruxsati so'rovi #${id}: ${body.approve ? 'tasdiqlandi, endi rasm qo\'shishingiz mumkin' : 'rad etildi'}.`, `img-req-decided:${id}`);
      if (body.approve) {
        await c.query(
          'UPDATE company_products SET can_add_images = true WHERE company_id = $1 AND product_id = $2',
          [companyId, productId],
        );
      }
      await audit(c, { action: body.approve ? 'image_request.approve' : 'image_request.reject', objectType: 'image_request', objectId: String(id), newValue: { companyId, productId }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}
