// Firma egasi kabineti (§10, §12). Har route: autentifikatsiya → firma doirasidagi ruxsat → validatsiya → tranzaksiya → audit.
// Firma faqat o'zining va o'ziga biriktirilgan mahsulot/buyurtmalarni ko'radi (requireCan companyId bilan).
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

// Narx/chegirma yozuvchilari firma qatorini FOR UPDATE bilan qulflaydi: buyurtma (FOR SHARE) bilan ketma-ket ishlaydi
async function assertCompanyActive(c: { query: Pool['query'] }, companyId: number): Promise<void> {
  const r = await c.query('SELECT status FROM companies WHERE id = $1 FOR UPDATE', [companyId]);
  if (!r.rowCount) throw new HttpError(404, 'firma topilmadi');
  if (r.rows[0].status !== 'active') throw new HttpError(409, 'firma faol emas');
}

// Mahsulot shu firmaga Super Admin tomonidan biriktirilgan va faol bo'lishi kerak
async function assertProductForCompany(c: { query: Pool['query'] }, companyId: number, productId: number): Promise<void> {
  const r = await c.query(
    `SELECT 1 FROM company_products cp JOIN products p ON p.id = cp.product_id
      WHERE cp.company_id = $1 AND cp.product_id = $2 AND cp.approved_by_super_admin AND p.status = 'active'`,
    [companyId, productId],
  );
  if (!r.rowCount) throw new HttpError(409, 'mahsulot bu firmaga biriktirilmagan yoki tasdiqlanmagan');
}

export function registerCompanyCabinetRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);

  // Foydalanuvchi egalik qiladigan yoki firma doirasida rol olgan firmalar (bir akkaunt — bir nechta firma)
  app.get('/me/companies', async (req) => {
    const auth = await who(req);
    const r = await pool.query(
      `SELECT DISTINCT c.id, c.name, c.status, c.region_id
         FROM companies c
         LEFT JOIN user_roles ur ON ur.scope_type = 'company' AND ur.scope_id = c.id AND ur.user_id = $1
        WHERE c.status <> 'deleted' AND (c.owner_id = $1 OR ur.user_id IS NOT NULL)
        ORDER BY c.id`,
      [auth.userId],
    );
    return { companies: r.rows };
  });

  // Barcha o'z firmalari bo'yicha umumiy hisobot (§10). Faqat ruxsat berilgan firmalar kesimida.
  app.get('/me/companies/summary', async (req) => {
    const auth = await who(req);
    const r = await pool.query(
      `SELECT c.id, c.name,
              (SELECT count(*)::int FROM orders o JOIN stores s ON s.id = o.store_id
                WHERE s.company_id = c.id AND o.created_at >= date_trunc('day', now())) AS orders_today,
              (SELECT count(*)::int FROM orders o JOIN stores s ON s.id = o.store_id
                WHERE s.company_id = c.id AND o.status = 'new') AS orders_new,
              (SELECT count(*)::int FROM company_products cp WHERE cp.company_id = c.id AND cp.approved_by_super_admin AND cp.is_visible) AS products_visible
         FROM companies c
         LEFT JOIN user_roles ur ON ur.scope_type = 'company' AND ur.scope_id = c.id AND ur.user_id = $1
        WHERE c.status = 'active' AND (c.owner_id = $1 OR ur.user_id IS NOT NULL)
        GROUP BY c.id, c.name ORDER BY c.id`,
      [auth.userId],
    );
    return { companies: r.rows };
  });

  app.get('/companies/:id/summary', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'company.view', { companyId: id });
    const r = await pool.query(
      `SELECT
         (SELECT count(*)::int FROM company_products cp WHERE cp.company_id = $1 AND cp.approved_by_super_admin AND cp.is_visible) AS products_visible,
         (SELECT count(*)::int FROM orders o JOIN stores s ON s.id = o.store_id WHERE s.company_id = $1 AND o.created_at >= date_trunc('day', now())) AS orders_today,
         (SELECT count(*)::int FROM orders o JOIN stores s ON s.id = o.store_id WHERE s.company_id = $1 AND o.status = 'new') AS orders_new,
         (SELECT count(*)::int FROM stores WHERE company_id = $1 AND status = 'active') AS stores_active,
         (SELECT count(*)::int FROM discounts WHERE company_id = $1 AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())) AS discounts_active`,
      [id],
    );
    return r.rows[0];
  });

  app.put('/companies/:id', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'company.manage', { companyId: id });
    const body = z.object({ name: z.string().trim().min(2).max(120) }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query('SELECT name FROM companies WHERE id = $1 AND status <> \'deleted\' FOR UPDATE', [id]);
      if (!old.rowCount) throw new HttpError(404, 'firma topilmadi');
      await c.query('UPDATE companies SET name = $2 WHERE id = $1', [id, body.name]);
      await audit(c, { action: 'company.rename', objectType: 'company', objectId: String(id), oldValue: { name: old.rows[0].name }, newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Super Admin biriktirgan mahsulotlar (tasdiqlanmaganlari ko'rinmaydi)
  app.get('/companies/:id/products', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'product.view', { companyId: id });
    const r = await pool.query(
      `SELECT p.id, p.name, cp.is_visible,
              coalesce(json_agg(json_build_object(
                'variantId', pv.id, 'sku', pv.sku,
                'price', (SELECT pr.amount FROM prices pr
                           WHERE pr.variant_id = pv.id AND pr.company_id = $1 AND pr.price_type = 'base' AND pr.valid_to IS NULL)
              ) ORDER BY pv.id) FILTER (WHERE pv.id IS NOT NULL), '[]') AS variants
         FROM company_products cp
         JOIN products p ON p.id = cp.product_id AND p.status = 'active'
         LEFT JOIN product_variants pv ON pv.product_id = p.id
        WHERE cp.company_id = $1 AND cp.approved_by_super_admin
        GROUP BY p.id, p.name, cp.is_visible
        ORDER BY p.id`,
      [id],
    );
    return { products: r.rows };
  });

  // Narx: yangi bazaviy narx joriy narxni yopadi (valid_to). Tarix saqlanadi.
  app.post('/companies/:id/variants/:vid/price', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const vid = pid(req, 'vid');
    await requireCan(pool, auth, 'product.price.update', { companyId: id });
    const body = z.object({
      amount: z.number().min(0).max(1_000_000_000_000),
      currency: z.enum(['UZS', 'USD']).default('UZS'),
    }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      await assertCompanyActive(c, id);
      const v = await c.query('SELECT product_id FROM product_variants WHERE id = $1 FOR UPDATE', [vid]);
      if (!v.rowCount) throw new HttpError(404, 'variant topilmadi');
      await assertProductForCompany(c, id, Number(v.rows[0].product_id));

      const old = await c.query(
        `SELECT amount, currency FROM prices WHERE variant_id = $1 AND company_id = $2 AND price_type = 'base' AND valid_to IS NULL`,
        [vid, id],
      );
      await c.query(
        `UPDATE prices SET valid_to = now() WHERE variant_id = $1 AND company_id = $2 AND price_type = 'base' AND valid_to IS NULL`,
        [vid, id],
      );
      await c.query(
        `INSERT INTO prices (variant_id, company_id, price_type, amount, currency) VALUES ($1, $2, 'base', $3, $4)`,
        [vid, id, body.amount, body.currency],
      );
      await c.query(
        `INSERT INTO price_change_history (kind, company_id, variant_id, old_value, new_value) VALUES ('base', $1, $2, $3, $4)`,
        [id, vid, old.rows[0]?.amount ?? null, body.amount],
      );
      await audit(c, { action: 'price.set', objectType: 'variant', objectId: String(vid), oldValue: old.rows[0] ?? null, newValue: { companyId: id, ...body }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.get('/companies/:id/discounts', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'pricing.manage', { companyId: id });
    const r = await pool.query(
      `SELECT d.id, d.product_id, p.name AS product_name, d.percent, d.starts_at, d.ends_at
         FROM discounts d JOIN products p ON p.id = d.product_id
        WHERE d.company_id = $1 AND (d.ends_at IS NULL OR d.ends_at > now())
        ORDER BY d.id DESC`,
      [id],
    );
    return { discounts: r.rows };
  });

  app.post('/companies/:id/discounts', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'pricing.manage', { companyId: id });
    const body = z.object({
      productId: z.number().int().positive(),
      percent: z.number().min(0).max(100),
      endsAt: z.string().datetime().optional(),
    }).parse(req.body);
    const did = await withActor(pool, auth.userId, async (c) => {
      await assertCompanyActive(c, id);
      await assertProductForCompany(c, id, body.productId);
      const r = await c.query(
        `INSERT INTO discounts (company_id, product_id, percent, starts_at, ends_at)
         VALUES ($1, $2, $3, now(), $4) RETURNING id`,
        [id, body.productId, body.percent, body.endsAt ?? null],
      );
      await audit(c, { action: 'discount.create', objectType: 'product', objectId: String(body.productId), newValue: { companyId: id, percent: body.percent, endsAt: body.endsAt ?? null }, success: true, sessionId: auth.sessionId });
      return Number(r.rows[0].id);
    });
    return { id: did };
  });

  app.post('/companies/:id/discounts/:did/end', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const did = pid(req, 'did');
    await requireCan(pool, auth, 'pricing.manage', { companyId: id });
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `UPDATE discounts SET ends_at = now() WHERE id = $1 AND company_id = $2 AND (ends_at IS NULL OR ends_at > now()) RETURNING id`,
        [did, id],
      );
      if (!r.rowCount) throw new HttpError(404, 'chegirma topilmadi yoki tugagan');
      await audit(c, { action: 'discount.end', objectType: 'discount', objectId: String(did), success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Firmaning do'konlaridan kelgan buyurtmalar (§23)
  app.get('/companies/:id/orders', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'order.view', { companyId: id });
    const q = z.object({
      status: z.enum(ORDER_STATUSES).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }).parse(req.query);
    const r = await pool.query(
      `SELECT o.id, o.store_id, s.name AS store_name, o.status, o.total_amount, o.created_at
         FROM orders o JOIN stores s ON s.id = o.store_id
        WHERE s.company_id = $1 AND ($2::text IS NULL OR o.status = $2)
        ORDER BY o.id DESC LIMIT $3`,
      [id, q.status ?? null, q.limit],
    );
    return { orders: r.rows };
  });

  app.post('/companies/:id/orders/:oid/status', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const oid = pid(req, 'oid');
    // avval: holat o'zgartirish ruxsatlaridan kamida bittasi (aniq ruxsat tanaga qarab keyin)
    const statusPerms = ['order.accept', 'order.reject', 'order.status.change'];
    let allowed = false;
    for (const p of statusPerms) if (await can(pool, auth.userId, p, { companyId: id })) { allowed = true; break; }
    if (!allowed && !auth.isSuperAdmin) throw new HttpError(403, 'ruxsat yo\'q');
    const body = z.object({ status: z.enum(ORDER_STATUSES) }).parse(req.body);
    const to = body.status as OrderStatus;
    await requireCan(pool, auth, permissionForStatus(to), { companyId: id });
    await withActor(pool, auth.userId, async (c) => {
      const o = await c.query(
        `SELECT o.status, o.store_id FROM orders o JOIN stores s ON s.id = o.store_id
          WHERE o.id = $1 AND s.company_id = $2 FOR UPDATE OF o`,
        [oid, id],
      );
      if (!o.rowCount) throw new HttpError(404, 'buyurtma topilmadi');
      const from = o.rows[0].status as string;
      if (!canTransition(from, to)) throw new HttpError(409, `o'tish ruxsat etilmagan: ${from} → ${to}`);
      if (to === 'accepted') await deductForOrderAccept(c, oid, Number(o.rows[0].store_id), auth.userId);
      await c.query('UPDATE orders SET status = $2 WHERE id = $1', [oid, to]);
      await audit(c, { action: 'order.status', objectType: 'order', objectId: String(oid), oldValue: { status: from }, newValue: { status: to }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Xodimlar (§12): ro'yxat va huquqni bekor qilish. Egasini olib tashlab bo'lmaydi.
  app.get('/companies/:id/staff', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'staff.manage', { companyId: id });
    const r = await pool.query(
      `SELECT ur.id, u.id AS user_id, u.telegram_id, u.full_name, r.code AS role
         FROM user_roles ur JOIN users u ON u.id = ur.user_id JOIN roles r ON r.id = ur.role_id
        WHERE ur.scope_type = 'company' AND ur.scope_id = $1 AND r.code IN ('company_owner','manager','assistant')
        ORDER BY ur.id`,
      [id],
    );
    return { staff: r.rows };
  });

  app.delete('/companies/:id/staff/:urId', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const urId = pid(req, 'urId');
    await requireCan(pool, auth, 'staff.manage', { companyId: id });
    await withActor(pool, auth.userId, async (c) => {
      const t = await c.query(
        `SELECT ur.user_id, r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id
          WHERE ur.id = $1 AND ur.scope_type = 'company' AND ur.scope_id = $2`,
        [urId, id],
      );
      if (!t.rowCount) throw new HttpError(404, 'xodim topilmadi');
      if (t.rows[0].code === 'company_owner') throw new HttpError(409, 'firma egasini olib tashlab bo\'lmaydi');
      await c.query('DELETE FROM user_roles WHERE id = $1', [urId]);
      await c.query(
        `UPDATE employees SET status = 'inactive' WHERE user_id = $1 AND company_id = $2`,
        [t.rows[0].user_id, id],
      );
      await audit(c, { action: 'staff.remove', objectType: 'user', objectId: String(t.rows[0].user_id), oldValue: { role: t.rows[0].code, companyId: id }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}

// Firma kategoriyani ko'rsatadi/yashiradi (§41.4). Standart: yashirin — egasi yoqishi kerak.
export function registerCompanyCategoryRoute(app: FastifyInstance, pool: Pool): void {
  app.put('/companies/:id/categories/:catId', async (req) => {
    const auth = await authenticate(pool, req);
    const id = pid(req);
    const catId = pid(req, 'catId');
    await requireCan(pool, auth, 'category.manage', { companyId: id });
    const body = z.object({ visible: z.boolean() }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const cat = await c.query('SELECT 1 FROM categories WHERE id = $1 AND is_active', [catId]);
      if (!cat.rowCount) throw new HttpError(404, 'kategoriya topilmadi');
      await c.query(
        `INSERT INTO company_category_rules (company_id, category_id, is_visible, set_by)
         VALUES ($1, $2, $3, current_actor_id())
         ON CONFLICT (company_id, category_id) DO UPDATE SET is_visible = EXCLUDED.is_visible, set_by = EXCLUDED.set_by, updated_at = now()`,
        [id, catId, body.visible],
      );
      await audit(c, { action: 'company_category.visibility', objectType: 'category', objectId: String(catId), newValue: { companyId: id, visible: body.visible }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}

// Firma o'z mahsulotiga qo'shimcha rasm (§18.5): faqat Super Admin ruxsat bergan va biriktirilgan mahsulot
export function registerCompanyImageRoutes(app: FastifyInstance, pool: Pool): void {
  app.post('/companies/:id/products/:pid/images', async (req) => {
    const auth = await authenticate(pool, req);
    const id = pid(req);
    const productId = pid(req, 'pid');
    await requireCan(pool, auth, 'product.edit', { companyId: id });
    const body = z.object({
      url: z.string().max(2000).regex(/^https:\/\/\S+$/, 'faqat https URL'),
      variantId: z.number().int().positive().optional(),
    }).parse(req.body);
    const iid = await withActor(pool, auth.userId, async (c) => {
      const cp = await c.query(
        'SELECT can_add_images FROM company_products WHERE company_id = $1 AND product_id = $2 AND approved_by_super_admin',
        [id, productId],
      );
      if (!cp.rowCount) throw new HttpError(409, 'mahsulot firmaga biriktirilmagan');
      if (!cp.rows[0].can_add_images) throw new HttpError(403, 'rasm qo\'shish ruxsati berilmagan');
      if (body.variantId !== undefined) {
        const v = await c.query('SELECT 1 FROM product_variants WHERE id = $1 AND product_id = $2', [body.variantId, productId]);
        if (!v.rowCount) throw new HttpError(409, 'variant shu mahsulotga tegishli emas');
      }
      const r = await c.query(
        'INSERT INTO product_images (product_id, variant_id, url, company_id) VALUES ($1, $2, $3, $4) RETURNING id',
        [productId, body.variantId ?? null, body.url, id],
      );
      await audit(c, { action: 'product_image.company_add', objectType: 'product', objectId: String(productId), newValue: { companyId: id, url: body.url }, success: true, sessionId: auth.sessionId });
      return Number(r.rows[0].id);
    });
    return { id: iid };
  });

  // Firma faqat o'z yuklagan rasmini o'chira oladi
  app.delete('/companies/:id/product-images/:imgId', async (req) => {
    const auth = await authenticate(pool, req);
    const id = pid(req);
    const imgId = pid(req, 'imgId');
    await requireCan(pool, auth, 'product.edit', { companyId: id });
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query('DELETE FROM product_images WHERE id = $1 AND company_id = $2 RETURNING product_id', [imgId, id]);
      if (!r.rowCount) throw new HttpError(404, 'rasm topilmadi');
      await audit(c, { action: 'product_image.company_remove', objectType: 'product', objectId: String(r.rows[0].product_id), oldValue: { imageId: imgId }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}
