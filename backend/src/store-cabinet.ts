// Do'kon egasi kabineti (§11, §12, §22, §25, §26, §27). Har route do'kon doirasida tekshiriladi: requireCan(..., {storeId}).
// Do'kon rolini Super Admin beradi (store_owner, scope=store). Firma egasi bu yerga kirmaydi — firma kabineti alohida.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { canTransition, permissionForStatus, ORDER_STATUSES, type OrderStatus } from './order-state.js';
import { can, requireCan, type Auth } from './policy.js';
import { deductForOrderAccept } from './inventory.js';

const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

async function assertStoreActive(c: { query: Pool['query'] }, storeId: number): Promise<number> {
  const r = await c.query(
    `SELECT s.status, s.company_id, co.status AS company_status FROM stores s JOIN companies co ON co.id = s.company_id WHERE s.id = $1`,
    [storeId],
  );
  if (!r.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
  if (r.rows[0].status !== 'active' || r.rows[0].company_status !== 'active') throw new HttpError(409, 'do\'kon faol emas');
  return Number(r.rows[0].company_id);
}

export function registerStoreCabinetRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);

  // Do'konlar: do'kon egasi bir akkaunt bilan 5–10 do'konni boshqaradi (§11)
  app.get('/me/stores', async (req) => {
    const auth = await who(req);
    const r = await pool.query(
      `SELECT DISTINCT s.id, s.name, s.company_id, s.region_id, s.status, s.min_order_amount, s.lat, s.lng
         FROM stores s JOIN user_roles ur ON ur.scope_type = 'store' AND ur.scope_id = s.id AND ur.user_id = $1
         JOIN roles r ON r.id = ur.role_id AND r.code IN ('store_owner','manager','assistant')
        WHERE s.status <> 'deleted'
        ORDER BY s.id`,
      [auth.userId],
    );
    return { stores: r.rows };
  });

  app.get('/stores/:id/summary', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'report.view', { storeId: id });
    const r = await pool.query(
      `SELECT
         (SELECT count(*)::int FROM orders WHERE store_id = $1 AND created_at >= date_trunc('day', now())) AS orders_today,
         (SELECT count(*)::int FROM orders WHERE store_id = $1 AND status = 'new') AS orders_new,
         (SELECT coalesce(sum(p.amount), 0) FROM payments p JOIN orders o ON o.id = p.order_id
           WHERE o.store_id = $1 AND p.status = 'paid' AND p.created_at >= date_trunc('day', now())) AS paid_today,
         (SELECT count(*)::int FROM inventory WHERE store_id = $1 AND qty = 0) AS out_of_stock,
         (SELECT count(*)::int FROM store_districts WHERE store_id = $1) AS districts`,
      [id],
    );
    return r.rows[0];
  });

  app.get('/stores/:id/orders', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'order.view', { storeId: id });
    const q = z.object({
      status: z.enum(ORDER_STATUSES).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }).parse(req.query);
    const r = await pool.query(
      `SELECT o.id, o.status, o.total_amount, o.created_at FROM orders o
        WHERE o.store_id = $1 AND ($2::text IS NULL OR o.status = $2)
        ORDER BY o.id DESC LIMIT $3`,
      [id, q.status ?? null, q.limit],
    );
    return { orders: r.rows };
  });

  app.post('/stores/:id/orders/:oid/status', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const oid = pid(req, 'oid');
    const statusPerms = ['order.accept', 'order.reject', 'order.status.change'];
    let allowed = false;
    for (const p of statusPerms) if (await can(pool, auth.userId, p, { storeId: id })) { allowed = true; break; }
    if (!allowed && !auth.isSuperAdmin) throw new HttpError(403, 'ruxsat yo\'q');
    const body = z.object({ status: z.enum(ORDER_STATUSES) }).parse(req.body);
    const to = body.status as OrderStatus;
    await requireCan(pool, auth, permissionForStatus(to), { storeId: id });
    await withActor(pool, auth.userId, async (c) => {
      await assertStoreActive(c, id);
      const o = await c.query('SELECT status FROM orders WHERE id = $1 AND store_id = $2 FOR UPDATE', [oid, id]);
      if (!o.rowCount) throw new HttpError(404, 'buyurtma topilmadi');
      const from = o.rows[0].status as string;
      if (!canTransition(from, to)) throw new HttpError(409, `o'tish ruxsat etilmagan: ${from} → ${to}`);
      if (to === 'accepted') await deductForOrderAccept(c, oid, id, auth.userId);
      await c.query('UPDATE orders SET status = $2 WHERE id = $1', [oid, to]);
      await audit(c, { action: 'order.status', objectType: 'order', objectId: String(oid), oldValue: { status: from }, newValue: { status: to }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.put('/stores/:id/settings', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'store.manage', { storeId: id });
    const body = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      minOrderAmount: z.number().min(0).max(1_000_000_000).optional(),
    }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query('SELECT name, min_order_amount FROM stores WHERE id = $1 AND status <> \'deleted\' FOR UPDATE', [id]);
      if (!old.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
      await c.query(
        `UPDATE stores SET name = coalesce($2, name), min_order_amount = coalesce($3, min_order_amount) WHERE id = $1`,
        [id, body.name ?? null, body.minOrderAmount ?? null],
      );
      await audit(c, { action: 'store.settings', objectType: 'store', objectId: String(id), oldValue: { name: old.rows[0].name, minOrderAmount: old.rows[0].min_order_amount }, newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Lokatsiya (§27): koordinatalar diapazonda, 6 raqam aniqlik
  app.put('/stores/:id/location', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'store.manage', { storeId: id });
    const body = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).parse(req.body);
    const lat = Number(body.lat.toFixed(6));
    const lng = Number(body.lng.toFixed(6));
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query('UPDATE stores SET lat = $2, lng = $3 WHERE id = $1 AND status <> \'deleted\' RETURNING id', [id, lat, lng]);
      if (!r.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
      await audit(c, { action: 'store.location', objectType: 'store', objectId: String(id), newValue: { lat, lng }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Yetkazib berish hududi (§26): faqat do'kon viloyatidagi faol tumanlar
  app.get('/stores/:id/districts', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'store.manage', { storeId: id });
    const r = await pool.query(
      `SELECT d.id, d.name, (sd.store_id IS NOT NULL) AS assigned
         FROM stores s JOIN districts d ON d.region_id = s.region_id AND d.is_active
         LEFT JOIN store_districts sd ON sd.store_id = s.id AND sd.district_id = d.id
        WHERE s.id = $1 ORDER BY d.name`,
      [id],
    );
    return { districts: r.rows };
  });

  app.put('/stores/:id/districts', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'store.manage', { storeId: id });
    const body = z.object({ districtIds: z.array(z.number().int().positive()).max(500) }).parse(req.body);
    const unique = [...new Set(body.districtIds)];
    await withActor(pool, auth.userId, async (c) => {
      await assertStoreActive(c, id);
      if (unique.length) {
        const ok = await c.query(
          `SELECT count(*)::int AS n FROM districts d JOIN stores s ON s.id = $1
            WHERE d.id = ANY($2::bigint[]) AND d.region_id = s.region_id AND d.is_active`,
          [id, unique],
        );
        if (ok.rows[0].n !== unique.length) throw new HttpError(409, 'tuman shu viloyatda emas yoki faol emas');
      }
      await c.query('DELETE FROM store_districts WHERE store_id = $1', [id]);
      for (const d of unique) {
        await c.query('INSERT INTO store_districts (store_id, district_id) VALUES ($1, $2)', [id, d]);
      }
      await audit(c, { action: 'store.districts', objectType: 'store', objectId: String(id), newValue: { districtIds: unique }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true, count: unique.length };
  });

  // Moliya (§25): kunlik to'langan summa. To'lov holati 'paid' bo'lsa hisoblanadi.
  app.get('/stores/:id/finance', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'report.view', { storeId: id });
    const r = await pool.query(
      `SELECT date_trunc('day', p.created_at) AS day,
              sum(p.amount) FILTER (WHERE p.status = 'paid') AS paid,
              sum(p.amount) FILTER (WHERE p.status = 'failed') AS failed,
              sum(p.amount) FILTER (WHERE p.status = 'refunded') AS refunded
         FROM payments p JOIN orders o ON o.id = p.order_id
        WHERE o.store_id = $1 AND p.created_at >= now() - interval '30 days'
        GROUP BY 1 ORDER BY 1 DESC`,
      [id],
    );
    return { days: r.rows };
  });

  app.get('/stores/:id/staff', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'staff.manage', { storeId: id });
    const r = await pool.query(
      `SELECT ur.id, u.id AS user_id, u.telegram_id, r.code AS role
         FROM user_roles ur JOIN users u ON u.id = ur.user_id JOIN roles r ON r.id = ur.role_id
        WHERE ur.scope_type = 'store' AND ur.scope_id = $1 AND r.code IN ('store_owner','manager','assistant')
        ORDER BY ur.id`,
      [id],
    );
    return { staff: r.rows };
  });

  app.delete('/stores/:id/staff/:urId', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const urId = pid(req, 'urId');
    await requireCan(pool, auth, 'staff.manage', { storeId: id });
    await withActor(pool, auth.userId, async (c) => {
      const t = await c.query(
        `SELECT ur.user_id, r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id
          WHERE ur.id = $1 AND ur.scope_type = 'store' AND ur.scope_id = $2`,
        [urId, id],
      );
      if (!t.rowCount) throw new HttpError(404, 'xodim topilmadi');
      if (t.rows[0].code === 'store_owner') throw new HttpError(409, 'do\'kon egasini olib tashlab bo\'lmaydi');
      await c.query('DELETE FROM user_roles WHERE id = $1', [urId]);
      await c.query(`UPDATE employees SET status = 'inactive' WHERE user_id = $1 AND store_id = $2`, [t.rows[0].user_id, id]);
      await audit(c, { action: 'staff.remove', objectType: 'user', objectId: String(t.rows[0].user_id), oldValue: { role: t.rows[0].code, storeId: id }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}
