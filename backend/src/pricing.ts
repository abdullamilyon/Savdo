// Narx tizimi (017): 20% ustama, do'kon qo'lda narxi, narx tarixi.
// Formula: iste'molchi narxi = baza + baza * markup / 100. Chegirma (discounts) undan keyin qo'llanadi.
// Do'kon qo'lda kiritgan narx (override) ustama va chegirmadan ustun; ustama o'zgarganda u qayta hisoblanmaydi.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { requireAdminPerm } from './admin-cabinet.js';
import { requireCan, type Auth } from './policy.js';

export const DEFAULT_MARKUP_PERCENT = 20;

// Float xatosiz yaxlitlash: 10.005 → 10.01 (oddiy n*100 da 1000.4999… chiqadi).
export const money = (n: number): number => Number(`${Math.round(Number(`${n}e2`))}e-2`);

export function consumerBasePrice(base: number, markupPercent: number): number {
  return money((base * (100 + markupPercent)) / 100);
}

export function finalConsumerPrice(input: {
  base: number;
  markupPercent: number;
  discountPercent: number;
  override: number | null;
}): number {
  if (input.override !== null) return money(input.override);
  return money((consumerBasePrice(input.base, input.markupPercent) * (100 - input.discountPercent)) / 100);
}

const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

// Istalgan bitta ruxsat bo'lsa o'tkazadi. Faqat 403 da keyingisini tekshiradi, boshqa xatoni qayta tashlaydi.
async function requireAnyCan(pool: Pool, auth: Auth, perms: string[], scope: { storeId: number }): Promise<void> {
  let last: unknown;
  for (const p of perms) {
    try { await requireCan(pool, auth, p, scope); return; } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 403) throw e;
      last = e;
    }
  }
  throw last;
}

export function registerPricingRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);

  // Super Admin: firma ustama foizini o'zgartiradi. Iste'molchi narxlari keyingi so'rovda avtomatik qayta hisoblanadi.
  app.put('/admin/companies/:id/markup', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'companies.edit');
    const id = pid(req);
    const body = z.object({ markupPercent: z.number().min(0).max(500) }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query('SELECT markup_percent FROM companies WHERE id = $1 AND status <> \'deleted\' FOR UPDATE', [id]);
      if (!old.rowCount) throw new HttpError(404, 'firma topilmadi');
      const next = money(body.markupPercent);
      await c.query('UPDATE companies SET markup_percent = $2 WHERE id = $1', [id, next]);
      await c.query(
        `INSERT INTO price_change_history (kind, company_id, old_value, new_value) VALUES ('markup', $1, $2, $3)`,
        [id, old.rows[0].markup_percent, next],
      );
      await audit(c, { action: 'company.markup', objectType: 'company', objectId: String(id), oldValue: { markupPercent: Number(old.rows[0].markup_percent) }, newValue: { markupPercent: next }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Super Admin: narx o'zgarishi tarixi (kim, qachon, nima o'zgardi)
  app.get('/admin/price-history', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'companies.view');
    const q = z.object({ companyId: z.coerce.number().int().positive() }).parse(req.query);
    const r = await pool.query(
      `SELECT h.id, h.kind, h.company_id, h.store_id, h.variant_id, h.old_value, h.new_value, h.actor_id, h.created_at
         FROM price_change_history h WHERE h.company_id = $1 ORDER BY h.id DESC LIMIT 500`,
      [q.companyId],
    );
    return { history: r.rows };
  });

  // Do'kon: o'z mahsulotlari narxlari (baza, ustama, qo'lda narx, yakuniy iste'molchi narxi).
  app.get('/stores/:id/prices', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    await requireAnyCan(pool, auth, ['price.consumer.override', 'pricing.manage'], { storeId });
    const st = await pool.query('SELECT company_id FROM stores WHERE id = $1 AND status <> \'deleted\'', [storeId]);
    if (!st.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
    const companyId = Number(st.rows[0].company_id);
    const r = await pool.query(
      `SELECT pv.id AS variant_id, pv.sku, p.id AS product_id, p.name AS product_name, p.category_id,
              (SELECT spn.name FROM store_product_names spn WHERE spn.store_id = $1 AND spn.product_id = p.id) AS name_override,
              (SELECT pr.amount FROM prices pr WHERE pr.variant_id = pv.id AND pr.company_id = $2
                 AND pr.price_type = 'base' AND pr.valid_to IS NULL ORDER BY pr.valid_from DESC LIMIT 1) AS base_price,
              (SELECT co.markup_percent FROM companies co WHERE co.id = $2) AS markup_percent,
              (SELECT spo.amount FROM store_price_overrides spo WHERE spo.store_id = $1 AND spo.variant_id = pv.id) AS override_price,
              (SELECT max(d.percent) FROM discounts d WHERE d.company_id = $2 AND (d.store_id IS NULL OR d.store_id = $1)
                 AND d.product_id = p.id AND d.starts_at <= now() AND (d.ends_at IS NULL OR d.ends_at > now())) AS discount_percent
         FROM product_variants pv
         JOIN products p ON p.id = pv.product_id
         JOIN company_products cp ON cp.product_id = pv.product_id AND cp.company_id = $2
        WHERE cp.approved_by_super_admin AND cp.is_visible
        ORDER BY p.name, pv.id`,
      [storeId, companyId],
    );
    return {
      prices: r.rows.map((v) => {
        const base = v.base_price === null ? null : Number(v.base_price);
        const markup = Number(v.markup_percent ?? DEFAULT_MARKUP_PERCENT);
        const override = v.override_price === null ? null : Number(v.override_price);
        const discount = Number(v.discount_percent ?? 0);
        return {
          variantId: Number(v.variant_id),
          productId: Number(v.product_id),
          categoryId: v.category_id === null ? null : Number(v.category_id),
          sku: v.sku,
          productName: v.name_override ?? v.product_name,
          originalName: v.product_name,
          basePrice: base,
          markupPercent: markup,
          consumerPrice: base === null ? null : consumerBasePrice(base, markup),
          discountPercent: discount,
          overridePrice: override,
          finalPrice: base === null && override === null ? null : finalConsumerPrice({ base: base ?? 0, markupPercent: markup, discountPercent: discount, override }),
        };
      }),
    };
  });

  // Do'kon: mahsulot nomini o'zgartiradi (firma katalogiga tegmaydi). name: null — asl nomga qaytaradi.
  app.put('/stores/:id/products/:pid/name', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    const productId = pid(req, 'pid');
    await requireCan(pool, auth, 'product.name.edit', { storeId });
    const body = z.object({ name: z.string().trim().min(2).max(120).nullable() }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const st = await c.query(
        `SELECT s.company_id, s.status, co.status AS company_status FROM stores s JOIN companies co ON co.id = s.company_id WHERE s.id = $1`,
        [storeId],
      );
      if (!st.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
      if (st.rows[0].status !== 'active' || st.rows[0].company_status !== 'active') throw new HttpError(409, 'do\'kon faol emas');
      const vis = await c.query(
        `SELECT p.id FROM products p JOIN company_products cp ON cp.product_id = p.id AND cp.company_id = $2
          WHERE p.id = $1 AND cp.approved_by_super_admin AND cp.is_visible`,
        [productId, st.rows[0].company_id],
      );
      if (!vis.rowCount) throw new HttpError(404, 'mahsulot bu firmada topilmadi');
      if (body.name === null) {
        await c.query('DELETE FROM store_product_names WHERE store_id = $1 AND product_id = $2', [storeId, productId]);
      } else {
        await c.query(
          `INSERT INTO store_product_names (store_id, product_id, name, set_by, updated_at) VALUES ($1, $2, $3, current_actor_id(), now())
           ON CONFLICT (store_id, product_id) DO UPDATE SET name = EXCLUDED.name, set_by = EXCLUDED.set_by, updated_at = now()`,
          [storeId, productId, body.name],
        );
      }
      await audit(c, { action: 'store.product_name', objectType: 'product', objectId: String(productId), newValue: { storeId, name: body.name }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Do'kon: bitta mahsulot uchun iste'molchi narxini qo'lda belgilaydi (amount) yoki qaytaradi (amount: null).
  // Baza narxga tegilmaydi — bu route faqat store_price_overrides ga yozadi.
  app.put('/stores/:id/variants/:vid/price-override', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    const vid = pid(req, 'vid');
    await requireCan(pool, auth, 'price.consumer.override', { storeId });
    // Bittasi: amount (so'm, null — bekor qilish) yoki percent (baza narx ustiga foiz, masalan 25 → baza × 1.25)
    const body = z.object({
      amount: z.number().min(0).max(1_000_000_000_000).nullable().optional(),
      percent: z.number().min(0).max(500).optional(),
    }).parse(req.body);
    if ((body.amount !== undefined) === (body.percent !== undefined)) throw new HttpError(400, 'amount yoki percent — bittasini yuboring');
    await withActor(pool, auth.userId, async (c) => {
      const st = await c.query(
        `SELECT s.company_id, s.status, co.status AS company_status
           FROM stores s JOIN companies co ON co.id = s.company_id WHERE s.id = $1 FOR UPDATE OF s`,
        [storeId],
      );
      if (!st.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
      if (st.rows[0].status !== 'active' || st.rows[0].company_status !== 'active') throw new HttpError(409, 'do\'kon faol emas');
      const companyId = Number(st.rows[0].company_id);

      // Variant shu firmaning tasdiqlangan, ko'rinadigan mahsulotiga tegishli bo'lishi shart
      const vis = await c.query(
        `SELECT pv.id FROM product_variants pv
           JOIN company_products cp ON cp.product_id = pv.product_id AND cp.company_id = $2
          WHERE pv.id = $1 AND cp.approved_by_super_admin AND cp.is_visible`,
        [vid, companyId],
      );
      if (!vis.rowCount) throw new HttpError(404, 'mahsulot bu firmada topilmadi');

      let amountIn: number | null | undefined = body.amount;
      if (body.percent !== undefined) {
        const b = await c.query(
          `SELECT pr.amount FROM prices pr WHERE pr.variant_id = $1 AND pr.company_id = $2 AND pr.price_type = 'base' AND pr.valid_to IS NULL
            ORDER BY pr.valid_from DESC LIMIT 1`,
          [vid, companyId],
        );
        if (!b.rowCount) throw new HttpError(409, 'baza narx belgilanmagan: avval firma narx kiritsin');
        amountIn = money(Number(b.rows[0].amount) * (100 + body.percent) / 100);
      }
      const old = await c.query('SELECT amount FROM store_price_overrides WHERE store_id = $1 AND variant_id = $2 FOR UPDATE', [storeId, vid]);
      const oldAmount = old.rowCount ? Number(old.rows[0].amount) : null;

      if (amountIn === null) {
        await c.query('DELETE FROM store_price_overrides WHERE store_id = $1 AND variant_id = $2', [storeId, vid]);
        await c.query(
          `INSERT INTO price_change_history (kind, company_id, store_id, variant_id, old_value, new_value) VALUES ('consumer_override_clear', $1, $2, $3, $4, NULL)`,
          [companyId, storeId, vid, oldAmount],
        );
      } else {
        const amount = money(amountIn as number);
        await c.query(
          `INSERT INTO store_price_overrides (store_id, variant_id, company_id, amount, set_by, updated_at)
           VALUES ($1, $2, $3, $4, current_actor_id(), now())
           ON CONFLICT (store_id, variant_id) DO UPDATE SET amount = EXCLUDED.amount, set_by = EXCLUDED.set_by, updated_at = now()`,
          [storeId, vid, companyId, amount],
        );
        await c.query(
          `INSERT INTO price_change_history (kind, company_id, store_id, variant_id, old_value, new_value) VALUES ('consumer_override', $1, $2, $3, $4, $5)`,
          [companyId, storeId, vid, oldAmount, amount],
        );
      }
      await audit(c, { action: 'store.price_override', objectType: 'variant', objectId: String(vid), oldValue: { storeId, amount: oldAmount }, newValue: { storeId, amount: amountIn, percent: body.percent ?? null }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}
