// Yetkazib berish (§26). Do'kon shartlarini belgilaydi. Yetkazish holati buyurtma holatini boshqaradi
// (order-state orqali — buyurtma o'tkazib yuborilmaydi). Kuryer — do'kon xodimi, 'delivery.handle' ruxsati bilan.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { canTransition, type OrderStatus } from './order-state.js';
import { requireCan, type Auth } from './policy.js';

type Q = { query: Pool['query'] };
const money = (n: number) => Math.round(n * 100) / 100;
const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

export const DELIVERY_TRANSITIONS: Record<string, readonly string[]> = {
  pending: ['assigned', 'ready', 'cancelled'],
  assigned: ['picked_up', 'failed'],
  ready: ['delivered', 'failed'],
  picked_up: ['delivered', 'failed'],
  delivered: [],
  failed: [],
  cancelled: [],
};

// Yetkazish fee: do'kon belgilagan narx; bepul chegaradan oshsa 0. Faqat tovarlar summasi hisobga olinadi.
export function deliveryFee(goodsTotal: number, s: { delivery_fee: number; free_delivery_threshold: number | null }): number {
  if (s.free_delivery_threshold !== null && goodsTotal >= Number(s.free_delivery_threshold)) return 0;
  return money(Number(s.delivery_fee));
}

// Buyurtmani yetkazish bosqichiga mos holatga olib boradi: zanjir bo'ylab, har o'tish canTransition bilan
export async function advanceOrderTo(c: Q, orderId: number, target: OrderStatus): Promise<void> {
  const cur = await c.query('SELECT status FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
  let status = cur.rows[0].status as string;
  const chain: OrderStatus[] = ['preparing', 'shipped', 'delivered'];
  for (let guard = 0; guard < 5 && status !== target; guard++) {
    const next = chain.find((x) => canTransition(status, x) && chainIndex(x) <= chainIndex(target));
    if (!next) throw new HttpError(409, `buyurtma holati ${status} → ${target} ga o'ta olmaydi`);
    await c.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, next]);
    status = next;
  }
}
function chainIndex(s: string): number {
  return ['accepted', 'preparing', 'shipped', 'delivered'].indexOf(s);
}

// Ruxsatlardan biri bo'lsa o'tkazadi (masalan, kuryer: handle yoki manage)
async function requireAny(pool: Pool, auth: Auth, perms: string[], scope: { storeId: number }): Promise<void> {
  let last: unknown = null;
  for (const p of perms) {
    try { await requireCan(pool, auth, p, scope); return; } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 403) throw e;
      last = e;
    }
  }
  throw last ?? new HttpError(403, 'ruxsat yo\'q');
}

export function registerDeliveryRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);

  // Ochiq ma'lumot: xaridor yetkazish shartlarini ko'radi (narxsiz katalog emas — faqat hudud va fee)
  app.get('/stores/:id/delivery-info', async (req) => {
    await who(req);
    const id = pid(req);
    const s = await pool.query(
      `SELECT delivery_enabled, pickup_enabled, delivery_fee, delivery_eta_minutes, free_delivery_threshold
         FROM stores WHERE id = $1 AND status = 'active'`,
      [id],
    );
    if (!s.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
    const d = await pool.query(
      `SELECT d.id, d.name FROM store_districts sd JOIN districts d ON d.id = sd.district_id
        WHERE sd.store_id = $1 AND d.is_active ORDER BY d.name`,
      [id],
    );
    const r = s.rows[0];
    return {
      deliveryEnabled: r.delivery_enabled,
      pickupEnabled: r.pickup_enabled,
      fee: Number(r.delivery_fee),
      etaMinutes: r.delivery_eta_minutes,
      freeThreshold: r.free_delivery_threshold === null ? null : Number(r.free_delivery_threshold),
      districts: d.rows,
    };
  });

  app.put('/stores/:id/delivery', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'store.manage', { storeId: id });
    const body = z.object({
      deliveryEnabled: z.boolean().optional(),
      pickupEnabled: z.boolean().optional(),
      fee: z.number().min(0).max(1_000_000_000).optional(),
      etaMinutes: z.number().int().min(5).max(1440).optional(),
      freeThreshold: z.number().min(0).max(1_000_000_000).nullable().optional(),
    }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `UPDATE stores SET
            delivery_enabled = coalesce($2, delivery_enabled),
            pickup_enabled = coalesce($3, pickup_enabled),
            delivery_fee = coalesce($4, delivery_fee),
            delivery_eta_minutes = coalesce($5, delivery_eta_minutes),
            free_delivery_threshold = CASE WHEN $6::boolean THEN $7::numeric ELSE free_delivery_threshold END
          WHERE id = $1 AND status <> 'deleted' RETURNING id`,
        [id, body.deliveryEnabled ?? null, body.pickupEnabled ?? null, body.fee ?? null, body.etaMinutes ?? null,
         body.freeThreshold !== undefined, body.freeThreshold ?? null],
      );
      if (!r.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
      await audit(c, { action: 'store.delivery', objectType: 'store', objectId: String(id), newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.get('/stores/:id/deliveries', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireAny(pool, auth, ['delivery.manage', 'delivery.handle'], { storeId: id });
    const q = z.object({ status: z.enum(['pending', 'assigned', 'ready', 'picked_up', 'delivered', 'failed', 'cancelled']).optional() }).parse(req.query);
    const r = await pool.query(
      `SELECT d.id, d.order_id, d.method, d.status, d.address, d.fee, d.eta_minutes, d.courier_user_id, u.telegram_id AS courier_telegram_id,
              o.total_amount, o.status AS order_status, d.created_at, d.failed_reason
         FROM deliveries d JOIN orders o ON o.id = d.order_id LEFT JOIN users u ON u.id = d.courier_user_id
        WHERE o.store_id = $1 AND ($2::text IS NULL OR d.status = $2)
        ORDER BY d.id DESC LIMIT 100`,
      [id, q.status ?? null],
    );
    return { deliveries: r.rows };
  });

  // Holat o'zgarishi. Tayinlash va tayyor/bekor — manage; kuryer olib ketishi va yetkazishi — handle yoki manage.
  app.post('/stores/:id/deliveries/:did/status', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    const did = pid(req, 'did');
    await requireAny(pool, auth, ['delivery.manage', 'delivery.handle'], { storeId });  // avval ruxsat, keyin tana
    const body = z.object({
      status: z.enum(['assigned', 'ready', 'picked_up', 'delivered', 'failed', 'cancelled']),
      courierTelegramId: z.number().int().positive().optional(),
      reason: z.string().trim().min(3).max(300).optional(),
    }).parse(req.body);
    const to = body.status;
    const perms = to === 'picked_up' || to === 'delivered' ? ['delivery.handle', 'delivery.manage'] : ['delivery.manage'];
    await requireAny(pool, auth, perms, { storeId });
    if (to === 'failed' && !body.reason) throw new HttpError(400, 'muvaffaqiyatsizlik sababi kerak');

    return withActor(pool, auth.userId, async (c) => {
      const d = await c.query(
        `SELECT d.id, d.status, d.method, d.order_id, o.status AS order_status
           FROM deliveries d JOIN orders o ON o.id = d.order_id
          WHERE d.id = $1 AND o.store_id = $2 FOR UPDATE OF d`,
        [did, storeId],
      );
      if (!d.rowCount) throw new HttpError(404, 'yetkazish topilmadi');
      const row = d.rows[0];
      const from = row.status as string;
      if (!(DELIVERY_TRANSITIONS[from] ?? []).includes(to)) throw new HttpError(409, `yetkazish o'tishi ruxsat etilmagan: ${from} → ${to}`);
      if (row.method === 'pickup' && (to === 'assigned' || to === 'picked_up')) throw new HttpError(409, 'olib ketish buyurtmasi uchun kuryer kerak emas');
      if (row.method === 'delivery' && to === 'ready') throw new HttpError(409, 'yetkazish buyurtmasi "tayyor" emas, kuryerga topshiriladi');

      let courierId: number | null = null;
      if (to === 'assigned') {
        if (body.courierTelegramId === undefined) throw new HttpError(400, 'kuryer Telegram ID si kerak');
        const u = await c.query('SELECT id FROM users WHERE telegram_id = $1', [body.courierTelegramId]);
        if (!u.rowCount) throw new HttpError(404, 'kuryer topilmadi');
        courierId = Number(u.rows[0].id);
        const ok = await c.query(
          `SELECT 1 FROM user_roles ur
             JOIN user_permission_grants g ON g.user_id = ur.user_id AND g.scope_type = 'store' AND g.scope_id = $2 AND g.revoked_at IS NULL
             JOIN permissions p ON p.id = g.permission_id AND p.code = 'delivery.handle'
            WHERE ur.user_id = $1 AND ur.scope_type = 'store' AND ur.scope_id = $2`,
          [courierId, storeId],
        );
        if (!ok.rowCount) throw new HttpError(409, 'bu foydalanuvchi do\'konning kuryeri emas (delivery.handle ruxsati yo\'q)');
        if (!['accepted', 'preparing'].includes(row.order_status)) throw new HttpError(409, 'buyurtma avval qabul qilinishi kerak');
        await advanceOrderTo(c, Number(row.order_id), 'preparing');
      }
      if (to === 'ready') {
        if (!['accepted', 'preparing'].includes(row.order_status)) throw new HttpError(409, 'buyurtma avval qabul qilinishi kerak');
        await advanceOrderTo(c, Number(row.order_id), 'preparing');
      }
      if (to === 'picked_up') await advanceOrderTo(c, Number(row.order_id), 'shipped');
      if (to === 'delivered') await advanceOrderTo(c, Number(row.order_id), 'delivered');

      await c.query(
        `UPDATE deliveries SET status = $2,
                courier_user_id = CASE WHEN $3::bigint IS NOT NULL THEN $3 ELSE courier_user_id END,
                assigned_at = CASE WHEN $2 = 'assigned' THEN now() ELSE assigned_at END,
                picked_up_at = CASE WHEN $2 = 'picked_up' THEN now() ELSE picked_up_at END,
                delivered_at = CASE WHEN $2 = 'delivered' THEN now() ELSE delivered_at END,
                failed_reason = CASE WHEN $2 = 'failed' THEN $4 ELSE failed_reason END
          WHERE id = $1`,
        [did, to, courierId, body.reason ?? null],
      );
      await audit(c, { action: 'delivery.status', objectType: 'delivery', objectId: String(did), oldValue: { status: from }, newValue: { status: to, courierId }, success: true, sessionId: auth.sessionId });
      return { ok: true, status: to };
    });
  });

  // Xaridor o'z buyurtmasining yetkazish holatini ko'radi
  app.get('/me/orders/:id/delivery', async (req) => {
    const auth = await who(req);
    const oid = pid(req);
    const r = await pool.query(
      `SELECT d.method, d.status, d.address, d.fee, d.eta_minutes, d.created_at, d.delivered_at, d.failed_reason
         FROM deliveries d JOIN orders o ON o.id = d.order_id WHERE d.order_id = $1 AND o.user_id = $2`,
      [oid, auth.userId],
    );
    if (!r.rowCount) throw new HttpError(404, 'yetkazish topilmadi');
    return r.rows[0];
  });
}
