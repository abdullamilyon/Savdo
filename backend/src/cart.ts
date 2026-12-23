// Savat va buyurtma (§21, §22, §23). Narx har doim serverda qayta hisoblanadi: customerCatalogRich yagona manba.
// Parol har so'rovda talab qilinadi (narx faqat do'kon parolidan keyin ko'rinadi — §13).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { customerCatalogRich, type CatalogProduct } from './catalog.js';
import { companyInventoryEnabled } from './inventory.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { checkStorePassword } from './passwords.js';
import { deliveryFee } from './delivery.js';

const money = (n: number) => Math.round(n * 100) / 100;
const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);
const passwordField = z.string().min(1).max(100);

interface VariantRef { product: CatalogProduct; variant: CatalogProduct['variants'][number] }

async function variantIndex(pool: Pool, storeId: number): Promise<Map<number, VariantRef>> {
  const products = await customerCatalogRich(pool, storeId);
  const m = new Map<number, VariantRef>();
  for (const p of products) for (const v of p.variants) m.set(v.id, { product: p, variant: v });
  return m;
}

// Mavjud qoldiq chegarasi: ombor yoqiq — qoldiq; o'chiq — mavjudlik (cheksiz emas, 1 dona sifatida)
function maxAvailable(inv: boolean, v: CatalogProduct['variants'][number]): number {
  if (!v.inStock) return 0;
  return inv ? v.qty : Number.MAX_SAFE_INTEGER;
}

async function buildCart(pool: Pool, userId: number, storeId: number) {
  const idx = await variantIndex(pool, storeId);
  const inv = await companyInventoryEnabled(pool, storeId);
  const st = await pool.query('SELECT min_order_amount FROM stores WHERE id = $1', [storeId]);
  const minOrder = Number(st.rows[0].min_order_amount);
  const cart = await pool.query('SELECT id FROM carts WHERE user_id = $1 AND store_id = $2', [userId, storeId]);
  const rows = cart.rowCount ? (await pool.query(
    'SELECT variant_id, qty, price_seen FROM cart_items WHERE cart_id = $1 ORDER BY variant_id', [cart.rows[0].id],
  )).rows : [];

  const lines = rows.map((r) => {
    const ref = idx.get(Number(r.variant_id));
    const unitPrice = ref?.variant.price ?? null;
    const seen = r.price_seen === null ? null : Number(r.price_seen);
    const qty = Number(r.qty);
    const available = ref ? maxAvailable(inv, ref.variant) : 0;
    return {
      variantId: Number(r.variant_id),
      productId: ref?.product.id ?? null,
      productName: ref?.product.name ?? null,
      unit: ref?.product.unit ?? null,
      sku: ref?.variant.sku ?? null,
      attributes: ref?.variant.attributes ?? {},
      image: ref?.product.images[0] ?? null,
      qty,
      unitPrice,
      priceSeen: seen,
      priceChanged: unitPrice !== null && seen !== null && Math.abs(unitPrice - seen) > 0.005,
      lineTotal: unitPrice === null ? null : money(unitPrice * qty),
      inStock: Boolean(ref) && qty <= available,
      available: ref ? (inv ? ref.variant.qty : null) : 0,
    };
  });
  const priced = lines.filter((l) => l.lineTotal !== null);
  const total = money(priced.reduce((s, l) => s + (l.lineTotal ?? 0), 0));
  const hasPriceChanges = lines.some((l) => l.priceChanged);
  const allOk = lines.length > 0 && lines.every((l) => l.unitPrice !== null && l.inStock);
  return {
    lines,
    total,
    minOrder,
    minOk: total >= minOrder,
    hasPriceChanges,
    canCheckout: allOk && total >= minOrder,
  };
}

export function registerCartRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest) => authenticate(pool, req);

  app.get('/stores/:id/cart', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    // Parol URL da emas (loglarga tushmasin): x-store-password sarlavhasida
    const password = passwordField.parse(req.headers['x-store-password']);
    await checkStorePassword(pool, storeId, 'public_customer', password, req.ip ?? null);
    return buildCart(pool, auth.userId, storeId);
  });

  // Savatga qo'shish: miqdor qo'shiladi, qoldiq chegarasi tekshiriladi, ko'rilgan narx yangilanadi
  app.post('/stores/:id/cart/items', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    const body = z.object({
      password: passwordField,
      variantId: z.number().int().positive(),
      qty: z.number().int().min(1).max(999),
    }).parse(req.body);
    await checkStorePassword(pool, storeId, 'public_customer', body.password, req.ip ?? null);
    const idx = await variantIndex(pool, storeId);
    const ref = idx.get(body.variantId);
    if (!ref || ref.variant.price === null) throw new HttpError(409, 'mahsulot bu do\'konda mavjud emas yoki narxi yo\'q');
    const inv = await companyInventoryEnabled(pool, storeId);
    return withActor(pool, auth.userId, async (c) => {
      const cart = await c.query(
        'INSERT INTO carts (user_id, store_id) VALUES ($1, $2) ON CONFLICT (user_id, store_id) DO UPDATE SET updated_at = now() RETURNING id',
        [auth.userId, storeId],
      );
      const cartId = Number(cart.rows[0].id);
      const cur = await c.query('SELECT qty FROM cart_items WHERE cart_id = $1 AND variant_id = $2', [cartId, body.variantId]);
      const total = Number(cur.rows[0]?.qty ?? 0) + body.qty;
      if (total > maxAvailable(inv, ref.variant)) throw new HttpError(409, 'qoldiq yetarli emas');
      await c.query(
        `INSERT INTO cart_items (cart_id, variant_id, qty, price_seen) VALUES ($1, $2, $3, $4)
         ON CONFLICT (cart_id, variant_id) DO UPDATE SET qty = EXCLUDED.qty, price_seen = EXCLUDED.price_seen`,
        [cartId, body.variantId, total, ref.variant.price],
      );
      return buildCart(c as unknown as Pool, auth.userId, storeId);
    });
  });

  // Miqdorni o'zgartirish; 0 bo'lsa qator o'chiriladi
  app.put('/stores/:id/cart/items/:vid', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    const vid = pid(req, 'vid');
    const body = z.object({ password: passwordField, qty: z.number().int().min(0).max(999) }).parse(req.body);
    await checkStorePassword(pool, storeId, 'public_customer', body.password, req.ip ?? null);
    const idx = await variantIndex(pool, storeId);
    const ref = idx.get(vid);
    const inv = await companyInventoryEnabled(pool, storeId);
    await withActor(pool, auth.userId, async (c) => {
      const cart = await c.query('SELECT id FROM carts WHERE user_id = $1 AND store_id = $2 FOR UPDATE', [auth.userId, storeId]);
      if (!cart.rowCount) throw new HttpError(404, 'savat bo\'sh');
      const cartId = Number(cart.rows[0].id);
      if (body.qty === 0) {
        await c.query('DELETE FROM cart_items WHERE cart_id = $1 AND variant_id = $2', [cartId, vid]);
        return;
      }
      if (!ref || ref.variant.price === null) throw new HttpError(409, 'mahsulot bu do\'konda mavjud emas');
      if (body.qty > maxAvailable(inv, ref.variant)) throw new HttpError(409, 'qoldiq yetarli emas');
      await c.query(
        `UPDATE cart_items SET qty = $3, price_seen = $4 WHERE cart_id = $1 AND variant_id = $2`,
        [cartId, vid, body.qty, ref.variant.price],
      );
    });
    return buildCart(pool, auth.userId, storeId);
  });

  // Buyurtma (§23): narxlar qayta hisoblanadi, minimal summa tekshiriladi, idempotent.
  // Narx o'zgargan bo'lsa — acceptPriceChanges: true bo'lmasa rad (xaridor tasdig'i).
  app.post('/stores/:id/orders', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    const body = z.object({
      password: passwordField,
      idempotencyKey: z.string().trim().min(8).max(100),
      acceptPriceChanges: z.boolean().default(false),
      deliveryMethod: z.enum(['delivery', 'pickup']).default('pickup'),
      address: z.string().trim().min(5).max(300).optional(),
      districtId: z.number().int().positive().optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
    }).parse(req.body);
    await checkStorePassword(pool, storeId, 'public_customer', body.password, req.ip ?? null);

    // Butun checkout bitta tranzaksiyada. Firma qatori FOR SHARE bilan qulflanadi: narx yozuvchilari (FOR UPDATE)
    // shu tugaguncha kutadi, shuning uchun validatsiya va yozuv bir xil, o'zgarmagan narxlar bilan bajariladi.
    return withActor(pool, auth.userId, async (c) => {
      const existing = await c.query('SELECT id, total_amount, status FROM orders WHERE idempotency_key = $1 AND user_id = $2', [body.idempotencyKey, auth.userId]);
      if (existing.rowCount) return { orderId: Number(existing.rows[0].id), total: Number(existing.rows[0].total_amount), status: existing.rows[0].status, duplicate: true };

      const st = await c.query('SELECT co.id FROM stores s JOIN companies co ON co.id = s.company_id WHERE s.id = $1 FOR SHARE OF co', [storeId]);
      if (!st.rowCount) throw new HttpError(404, 'do\'kon topilmadi');

      const view = await buildCart(c as unknown as Pool, auth.userId, storeId);
      if (!view.lines.length) throw new HttpError(409, 'savat bo\'sh');
      const bad = view.lines.filter((l) => l.unitPrice === null || !l.inStock);
      if (bad.length) throw Object.assign(new HttpError(409, 'ba\'zi mahsulotlar mavjud emas yoki qoldig\'i yetarli emas'), { details: bad.map((b) => b.variantId) });
      if (!view.minOk) throw new HttpError(409, `minimal buyurtma summasi: ${view.minOrder}`);
      if (view.hasPriceChanges && !body.acceptPriceChanges) {
        throw Object.assign(new HttpError(409, 'narxlar o\'zgargan, tasdiqlang'), { details: view.lines.filter((l) => l.priceChanged).map((l) => ({ variantId: l.variantId, from: l.priceSeen, to: l.unitPrice })) });
      }

      const cart = await c.query('SELECT id FROM carts WHERE user_id = $1 AND store_id = $2 FOR UPDATE', [auth.userId, storeId]);
      const cartId = Number(cart.rows[0].id);
      const o = await c.query(
        `INSERT INTO orders (user_id, store_id, status, total_amount, idempotency_key)
         VALUES ($1, $2, 'new', $3, $4) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
        [auth.userId, storeId, view.total, body.idempotencyKey],
      );
      if (!o.rowCount) {
        const again = await c.query('SELECT id, total_amount, status FROM orders WHERE idempotency_key = $1', [body.idempotencyKey]);
        return { orderId: Number(again.rows[0].id), total: Number(again.rows[0].total_amount), status: again.rows[0].status, duplicate: true };
      }
      const orderId = Number(o.rows[0].id);
      // Yetkazish (§26): do'kon shartlari, hudud, fee — tranzaksiya ichida
      const sRow = await c.query(
        `SELECT delivery_enabled, pickup_enabled, delivery_fee, delivery_eta_minutes, free_delivery_threshold FROM stores WHERE id = $1`,
        [storeId],
      );
      const sr = sRow.rows[0];
      let fee = 0;
      if (body.deliveryMethod === 'pickup') {
        if (!sr.pickup_enabled) throw new HttpError(409, 'olib ketish bu do\'konda yo\'q');
      } else {
        if (!sr.delivery_enabled) throw new HttpError(409, 'yetkazib berish bu do\'konda yo\'q');
        if (body.address === undefined || body.districtId === undefined) throw new HttpError(400, 'yetkazish uchun manzil va tuman kerak');
        const zone = await c.query('SELECT 1 FROM store_districts sd JOIN districts d ON d.id = sd.district_id WHERE sd.store_id = $1 AND sd.district_id = $2 AND d.is_active', [storeId, body.districtId]);
        if (!zone.rowCount) throw new HttpError(409, 'bu tuman do\'kon yetkazish hududiga kirmaydi');
        fee = deliveryFee(view.total, { delivery_fee: Number(sr.delivery_fee), free_delivery_threshold: sr.free_delivery_threshold === null ? null : Number(sr.free_delivery_threshold) });
      }
      const grand = money(view.total + fee);
      await c.query('UPDATE orders SET total_amount = $2 WHERE id = $1', [orderId, grand]);
      await c.query(
        `INSERT INTO deliveries (order_id, status, method, address, lat, lng, fee, eta_minutes, district_id)
         VALUES ($1, 'pending', $2, $3, $4, $5, $6, $7, $8)`,
        [orderId, body.deliveryMethod, body.address ?? null, body.lat ?? null, body.lng ?? null, fee,
         body.deliveryMethod === 'delivery' ? sr.delivery_eta_minutes : null, body.districtId ?? null],
      );
      for (const l of view.lines) {
        await c.query('INSERT INTO order_items (order_id, variant_id, qty, unit_price) VALUES ($1, $2, $3, $4)', [orderId, l.variantId, l.qty, l.unitPrice]);
      }
      await c.query('DELETE FROM cart_items WHERE cart_id = $1', [cartId]);
      await audit(c, { action: 'order.create', objectType: 'order', objectId: String(orderId), newValue: { storeId, total: view.total, lines: view.lines.length }, success: true, sessionId: auth.sessionId });
      return { orderId, total: grand, goods: view.total, fee, status: 'new', duplicate: false };
    });
  });

  app.get('/me/orders', async (req) => {
    const auth = await who(req);
    const r = await pool.query(
      `SELECT o.id, o.store_id, s.name AS store_name, o.status, o.total_amount, o.created_at
         FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.user_id = $1 ORDER BY o.id DESC LIMIT 100`,
      [auth.userId],
    );
    return { orders: r.rows };
  });

  app.get('/me/orders/:id', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const o = await pool.query(
      `SELECT o.id, o.store_id, s.name AS store_name, o.status, o.total_amount, o.created_at
         FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.id = $1 AND o.user_id = $2`,
      [id, auth.userId],
    );
    if (!o.rowCount) throw new HttpError(404, 'buyurtma topilmadi');
    const items = await pool.query(
      `SELECT oi.variant_id, p.name AS product_name, pv.sku, oi.qty, oi.unit_price
         FROM order_items oi JOIN product_variants pv ON pv.id = oi.variant_id JOIN products p ON p.id = pv.product_id
        WHERE oi.order_id = $1 ORDER BY oi.variant_id`,
      [id],
    );
    return { ...o.rows[0], items: items.rows };
  });

  // Xaridor faqat 'new' buyurtmani bekor qila oladi (qabul qilingach qoldiq allaqachon chiqgan)
  app.post('/me/orders/:id/cancel', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await withActor(pool, auth.userId, async (c) => {
      const o = await c.query('SELECT status FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, auth.userId]);
      if (!o.rowCount) throw new HttpError(404, 'buyurtma topilmadi');
      if (o.rows[0].status !== 'new') throw new HttpError(409, 'bu buyurtmani endi bekor qilib bo\'lmaydi');
      await c.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [id]);
      await c.query("UPDATE deliveries SET status = 'cancelled' WHERE order_id = $1 AND status = 'pending'", [id]);
      await audit(c, { action: 'order.cancel', objectType: 'order', objectId: String(id), oldValue: { status: 'new' }, newValue: { status: 'cancelled' }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}
