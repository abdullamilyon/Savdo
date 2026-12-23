// Ombor (§20). Qoldiq faqat shu modul orqali o'zgaradi: qator qulflanadi, manfiy qoldiq rad, har harakat tarixga yoziladi.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { requireCan, requireSaMfa, type Auth } from './policy.js';
import { canTransition, type OrderStatus } from './order-state.js';

type Q = { query: Pool['query'] };
const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

export async function companyInventoryEnabled(c: Q, storeId: number): Promise<boolean> {
  const r = await c.query(
    `SELECT co.inventory_enabled FROM stores s JOIN companies co ON co.id = s.company_id WHERE s.id = $1`,
    [storeId],
  );
  if (!r.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
  return Boolean(r.rows[0].inventory_enabled);
}

// Yagona harakat funksiyasi. delta > 0 — kirim, < 0 — chiqim. Qoldiq manfiy bo'lsa — rad.
export async function applyMovement(
  c: Q,
  p: { storeId: number; variantId: number; delta: number; kind: 'in' | 'out' | 'adjust' | 'order'; reason?: string | null; orderId?: number | null; actorId: number | null },
): Promise<number> {
  await c.query(
    `INSERT INTO inventory (store_id, variant_id, qty) VALUES ($1, $2, 0) ON CONFLICT (store_id, variant_id) DO NOTHING`,
    [p.storeId, p.variantId],
  );
  const cur = await c.query('SELECT qty FROM inventory WHERE store_id = $1 AND variant_id = $2 FOR UPDATE', [p.storeId, p.variantId]);
  const next = Number(cur.rows[0].qty) + p.delta;
  if (next < 0) throw new HttpError(409, 'qoldiq yetarli emas');
  await c.query('UPDATE inventory SET qty = $3, updated_at = now() WHERE store_id = $1 AND variant_id = $2', [p.storeId, p.variantId, next]);
  await c.query(
    `INSERT INTO inventory_movements (store_id, variant_id, kind, qty_delta, balance_after, reason, order_id, actor_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [p.storeId, p.variantId, p.kind, p.delta, next, p.reason ?? null, p.orderId ?? null, p.actorId],
  );
  return next;
}

// Buyurtma qabul qilinganda: ombor yoqiq bo'lsa, har element uchun chiqim. Ombor o'chiq bo'lsa — qoldiq o'zgarmaydi.
export async function deductForOrderAccept(c: Q, orderId: number, storeId: number, actorId: number | null): Promise<void> {
  if (!(await companyInventoryEnabled(c, storeId))) return;
  const items = await c.query('SELECT variant_id, qty FROM order_items WHERE order_id = $1 ORDER BY variant_id', [orderId]);
  for (const it of items.rows) {
    await applyMovement(c, { storeId, variantId: Number(it.variant_id), delta: -Number(it.qty), kind: 'order', orderId, reason: 'buyurtma qabul qilindi', actorId });
  }
}

export function registerInventoryRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);

  app.get('/stores/:id/inventory', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'inventory.manage', { storeId: id });
    const mode = await companyInventoryEnabled(pool, id);
    const r = await pool.query(
      `SELECT pv.id AS variant_id, p.name AS product_name, pv.sku, p.unit,
              coalesce(i.qty, 0) AS qty, coalesce(i.available, true) AS available, coalesce(i.min_qty, 0) AS min_qty
         FROM stores s
         JOIN company_products cp ON cp.company_id = s.company_id AND cp.approved_by_super_admin
         JOIN products p ON p.id = cp.product_id AND p.status = 'active'
         JOIN product_variants pv ON pv.product_id = p.id
         LEFT JOIN inventory i ON i.store_id = s.id AND i.variant_id = pv.id
        WHERE s.id = $1
        ORDER BY p.name, pv.id`,
      [id],
    );
    const items = r.rows.map((x) => ({
      ...x,
      low: mode && Number(x.min_qty) > 0 && Number(x.qty) <= Number(x.min_qty),
    }));
    return { inventoryMode: mode ? 'stock' : 'availability', items };
  });

  // Qoldiqni to'g'ridan-to'g'ri belgilash (inventarizatsiya): 'adjust' harakat sifatida yoziladi
  app.put('/stores/:id/inventory/:vid', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const vid = pid(req, 'vid');
    await requireCan(pool, auth, 'inventory.manage', { storeId: id });
    const body = z.object({ qty: z.number().int().min(0).max(1_000_000), reason: z.string().trim().max(200).optional() }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      if (!(await companyInventoryEnabled(c, id))) throw new HttpError(409, 'ombor bu firmada yoqilmagan');
      await assertVariantForStore(c, id, vid);
      const cur = await c.query('SELECT qty FROM inventory WHERE store_id = $1 AND variant_id = $2', [id, vid]);
      const delta = body.qty - Number(cur.rows[0]?.qty ?? 0);
      if (delta === 0) return;
      await applyMovement(c, { storeId: id, variantId: vid, delta, kind: 'adjust', reason: body.reason ?? 'inventarizatsiya', actorId: auth.userId });
      await audit(c, { action: 'inventory.adjust', objectType: 'variant', objectId: String(vid), newValue: { storeId: id, qty: body.qty }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Kirim / chiqim (§20): miqdor musbat, qoldiq manfiy bo'lmaydi
  app.post('/stores/:id/inventory/:vid/movements', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const vid = pid(req, 'vid');
    await requireCan(pool, auth, 'inventory.manage', { storeId: id });
    const body = z.object({
      kind: z.enum(['in', 'out']),
      qty: z.number().int().min(1).max(1_000_000),
      reason: z.string().trim().min(2).max(200),
    }).parse(req.body);
    const after = await withActor(pool, auth.userId, async (c) => {
      if (!(await companyInventoryEnabled(c, id))) throw new HttpError(409, 'ombor bu firmada yoqilmagan');
      await assertVariantForStore(c, id, vid);
      const bal = await applyMovement(c, {
        storeId: id, variantId: vid, delta: body.kind === 'in' ? body.qty : -body.qty,
        kind: body.kind, reason: body.reason, actorId: auth.userId,
      });
      await audit(c, { action: `inventory.${body.kind}`, objectType: 'variant', objectId: String(vid), newValue: { storeId: id, qty: body.qty, reason: body.reason }, success: true, sessionId: auth.sessionId });
      return bal;
    });
    return { balance: after };
  });

  app.get('/stores/:id/inventory/:vid/movements', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const vid = pid(req, 'vid');
    await requireCan(pool, auth, 'inventory.manage', { storeId: id });
    const q = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    const r = await pool.query(
      `SELECT id, kind, qty_delta, balance_after, reason, order_id, actor_id, created_at
         FROM inventory_movements WHERE store_id = $1 AND variant_id = $2 ORDER BY id DESC LIMIT $3`,
      [id, vid, q.limit],
    );
    return { movements: r.rows };
  });

  // Ombor o'chiq firmalarda mavjudlik (qo'lda yoqish/o'chirish)
  app.put('/stores/:id/inventory/:vid/availability', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const vid = pid(req, 'vid');
    await requireCan(pool, auth, 'inventory.manage', { storeId: id });
    const body = z.object({ available: z.boolean() }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      if (await companyInventoryEnabled(c, id)) throw new HttpError(409, 'ombor yoqilgan: mavjudlik qoldiqdan hisoblanadi');
      await assertVariantForStore(c, id, vid);
      await c.query(
        `INSERT INTO inventory (store_id, variant_id, qty, available) VALUES ($1, $2, 0, $3)
         ON CONFLICT (store_id, variant_id) DO UPDATE SET available = EXCLUDED.available, updated_at = now()`,
        [id, vid, body.available],
      );
      await audit(c, { action: 'inventory.availability', objectType: 'variant', objectId: String(vid), newValue: { storeId: id, available: body.available }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.put('/stores/:id/inventory/:vid/min', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const vid = pid(req, 'vid');
    await requireCan(pool, auth, 'inventory.manage', { storeId: id });
    const body = z.object({ minQty: z.number().int().min(0).max(1_000_000) }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      await assertVariantForStore(c, id, vid);
      await c.query(
        `INSERT INTO inventory (store_id, variant_id, qty, min_qty) VALUES ($1, $2, 0, $3)
         ON CONFLICT (store_id, variant_id) DO UPDATE SET min_qty = EXCLUDED.min_qty, updated_at = now()`,
        [id, vid, body.minQty],
      );
      await audit(c, { action: 'inventory.min', objectType: 'variant', objectId: String(vid), newValue: { storeId: id, minQty: body.minQty }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Super Admin: firma uchun omborni yoqish/o'chirish (§20)
  app.put('/admin/companies/:id/inventory', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const id = pid(req);
    const body = z.object({ enabled: z.boolean() }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query('SELECT inventory_enabled FROM companies WHERE id = $1 FOR UPDATE', [id]);
      if (!old.rowCount) throw new HttpError(404, 'firma topilmadi');
      await c.query('UPDATE companies SET inventory_enabled = $2 WHERE id = $1', [id, body.enabled]);
      await audit(c, { action: 'company.inventory', objectType: 'company', objectId: String(id), oldValue: { enabled: old.rows[0].inventory_enabled }, newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Super Admin: firma mahsulotiga qo'shimcha rasm yuklash huquqi (§18.5)
  app.put('/admin/companies/:id/products/:pid/images-permission', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const id = pid(req);
    const productId = pid(req, 'pid');
    const body = z.object({ allowed: z.boolean() }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        'UPDATE company_products SET can_add_images = $3 WHERE company_id = $1 AND product_id = $2 RETURNING company_id',
        [id, productId, body.allowed],
      );
      if (!r.rowCount) throw new HttpError(404, 'firma mahsuloti topilmadi');
      await audit(c, { action: 'company_product.images', objectType: 'product', objectId: String(productId), newValue: { companyId: id, allowed: body.allowed }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}

async function assertVariantForStore(c: Q, storeId: number, variantId: number): Promise<void> {
  const r = await c.query(
    `SELECT 1 FROM stores s
       JOIN product_variants pv ON pv.id = $2
       JOIN company_products cp ON cp.company_id = s.company_id AND cp.product_id = pv.product_id AND cp.approved_by_super_admin
      WHERE s.id = $1`,
    [storeId, variantId],
  );
  if (!r.rowCount) throw new HttpError(409, 'mahsulot firmaga biriktirilmagan');
}
