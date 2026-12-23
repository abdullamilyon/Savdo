// Super Admin: kategoriya, variant xususiyatlari, rasm, mahsulot birligi (§16, §17, §18). Har route MFA bilan.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { requireSaMfa } from './policy.js';

const MAX_DEPTH = 3;
const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

const attributesSchema = z.record(z.string().min(1).max(40), z.string().min(1).max(100))
  .refine((o) => Object.keys(o).length <= 10, 'xususiyatlar 10 tadan oshmasin');

const httpsUrl = z.string().max(2000).regex(/^https:\/\/\S+$/, 'faqat https URL');

// Kategoriya chuqurligi: ildiz = 1
async function depthOf(c: { query: Pool['query'] }, categoryId: number | null): Promise<number> {
  let d = 0;
  let cur = categoryId;
  while (cur !== null && d < 10) {
    const r = await c.query('SELECT parent_id FROM categories WHERE id = $1', [cur]);
    if (!r.rowCount) throw new HttpError(404, 'kategoriya topilmadi');
    d += 1;
    cur = r.rows[0].parent_id === null ? null : Number(r.rows[0].parent_id);
  }
  return d;
}

// Kichik daraxt balandligi (faqat tugun va avlodlari). Ko'chirishda chuqurlik chegarasini tekshirish uchun.
async function subtreeHeight(c: { query: Pool['query'] }, categoryId: number): Promise<number> {
  const r = await c.query(
    `WITH RECURSIVE t AS (
       SELECT id, 1 AS lvl FROM categories WHERE id = $1
       UNION ALL
       SELECT c.id, t.lvl + 1 FROM categories c JOIN t ON c.parent_id = t.id WHERE t.lvl < 10
     ) SELECT max(lvl)::int AS h FROM t`,
    [categoryId],
  );
  return r.rows[0].h;
}

export function registerAdminCatalogRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest) => authenticate(pool, req);

  app.post('/admin/categories', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const body = z.object({
      name: z.string().trim().min(2).max(100),
      parentId: z.number().int().positive().optional(),
      color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
      iconUrl: httpsUrl.optional(),
      imageUrl: httpsUrl.optional(),
      sortOrder: z.number().int().min(-10000).max(10000).default(0),
    }).parse(req.body);
    const id = await withActor(pool, auth.userId, async (c) => {
      const d = body.parentId ? await depthOf(c, body.parentId) : 0;
      if (d + 1 > MAX_DEPTH) throw new HttpError(409, 'kategoriya chuqurligi 3 dan oshmasin');
      const r = await c.query(
        `INSERT INTO categories (parent_id, name, color, icon_url, image_url, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [body.parentId ?? null, body.name, body.color ?? null, body.iconUrl ?? null, body.imageUrl ?? null, body.sortOrder],
      );
      await audit(c, { action: 'category.create', objectType: 'category', objectId: String(r.rows[0].id), newValue: body, success: true, sessionId: auth.sessionId });
      return Number(r.rows[0].id);
    });
    return { id };
  });

  // Qayta tartiblash, nom/rang/ikonka/rasm, ko'chirish, faollashtirish. Tsikl va chuqurlik tekshiriladi.
  app.put('/admin/categories/:id', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const id = pid(req);
    const body = z.object({
      name: z.string().trim().min(2).max(100).optional(),
      parentId: z.number().int().positive().nullable().optional(),
      color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().optional(),
      iconUrl: httpsUrl.nullable().optional(),
      imageUrl: httpsUrl.nullable().optional(),
      sortOrder: z.number().int().min(-10000).max(10000).optional(),
      isActive: z.boolean().optional(),
    }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query('SELECT parent_id FROM categories WHERE id = $1 FOR UPDATE', [id]);
      if (!old.rowCount) throw new HttpError(404, 'kategoriya topilmadi');
      if (body.parentId !== undefined) {
        if (body.parentId === id) throw new HttpError(409, 'kategoriya o\'ziga ota bo\'la olmaydi');
        if (body.parentId !== null) {
          const cyc = await c.query(
            `WITH RECURSIVE t AS (SELECT id FROM categories WHERE parent_id = $1
               UNION ALL SELECT c.id FROM categories c JOIN t ON c.parent_id = t.id)
             SELECT 1 FROM t WHERE id = $2`,
            [id, body.parentId],
          );
          if (cyc.rowCount) throw new HttpError(409, 'tsikl: avlodni ota qilib bo\'lmaydi');
          const pd = await depthOf(c, body.parentId);
          const h = await subtreeHeight(c, id);
          if (pd + h > MAX_DEPTH) throw new HttpError(409, 'kategoriya chuqurligi 3 dan oshmasin');
        }
      }
      await c.query(
        `UPDATE categories SET
            name = coalesce($2, name),
            parent_id = CASE WHEN $3::boolean THEN $4::bigint ELSE parent_id END,
            color = CASE WHEN $5::boolean THEN $6::text ELSE color END,
            icon_url = CASE WHEN $7::boolean THEN $8::text ELSE icon_url END,
            image_url = CASE WHEN $9::boolean THEN $10::text ELSE image_url END,
            sort_order = coalesce($11, sort_order),
            is_active = coalesce($12, is_active)
          WHERE id = $1`,
        [
          id, body.name ?? null,
          body.parentId !== undefined, body.parentId ?? null,
          body.color !== undefined, body.color ?? null,
          body.iconUrl !== undefined, body.iconUrl ?? null,
          body.imageUrl !== undefined, body.imageUrl ?? null,
          body.sortOrder ?? null, body.isActive ?? null,
        ],
      );
      await audit(c, { action: 'category.update', objectType: 'category', objectId: String(id), oldValue: { parentId: old.rows[0].parent_id }, newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.put('/admin/products/:id', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const id = pid(req);
    const body = z.object({
      name: z.string().trim().min(2).max(160).optional(),
      description: z.string().max(2000).nullable().optional(),
      unit: z.enum(['dona', 'kg', 'g', 'litr', 'ml', 'metr', 'juft', 'qadoq']).optional(),
      categoryId: z.number().int().positive().nullable().optional(),
    }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `UPDATE products SET name = coalesce($2, name),
                description = CASE WHEN $3::boolean THEN $4::text ELSE description END,
                unit = coalesce($5, unit),
                category_id = CASE WHEN $6::boolean THEN $7::bigint ELSE category_id END
          WHERE id = $1 RETURNING id`,
        [id, body.name ?? null, body.description !== undefined, body.description ?? null, body.unit ?? null,
         body.categoryId !== undefined, body.categoryId ?? null],
      );
      if (!r.rowCount) throw new HttpError(404, 'mahsulot topilmadi');
      await audit(c, { action: 'product.update', objectType: 'product', objectId: String(id), newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Universal variant (§17): xususiyatlar — kalit/qiymat juftlari (hajm, rang, razmer, model...)
  app.post('/admin/products/:id/variants', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const id = pid(req);
    const body = z.object({
      sku: z.string().trim().min(1).max(64).optional(),
      attributes: attributesSchema,
    }).parse(req.body);
    const vid = await withActor(pool, auth.userId, async (c) => {
      const p = await c.query('SELECT id FROM products WHERE id = $1 AND status <> \'deleted\'', [id]);
      if (!p.rowCount) throw new HttpError(404, 'mahsulot topilmadi');
      const r = await c.query(
        'INSERT INTO product_variants (product_id, sku, attributes) VALUES ($1, $2, $3::jsonb) RETURNING id',
        [id, body.sku ?? null, JSON.stringify(body.attributes)],
      );
      await audit(c, { action: 'variant.create', objectType: 'product', objectId: String(id), newValue: body, success: true, sessionId: auth.sessionId });
      return Number(r.rows[0].id);
    });
    return { id: vid };
  });

  // Mahsulot rasmi (§18): faqat https URL. Variant bo'lsa shu variant rasmi.
  app.post('/admin/products/:id/images', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const id = pid(req);
    const body = z.object({
      url: httpsUrl,
      variantId: z.number().int().positive().optional(),
      sortOrder: z.number().int().min(0).max(1000).default(0),
    }).parse(req.body);
    const iid = await withActor(pool, auth.userId, async (c) => {
      if (body.variantId !== undefined) {
        const v = await c.query('SELECT 1 FROM product_variants WHERE id = $1 AND product_id = $2', [body.variantId, id]);
        if (!v.rowCount) throw new HttpError(409, 'variant shu mahsulotga tegishli emas');
      }
      const r = await c.query(
        'INSERT INTO product_images (product_id, variant_id, url, sort_order) VALUES ($1, $2, $3, $4) RETURNING id',
        [id, body.variantId ?? null, body.url, body.sortOrder],
      );
      await audit(c, { action: 'product_image.add', objectType: 'product', objectId: String(id), newValue: { url: body.url, variantId: body.variantId ?? null }, success: true, sessionId: auth.sessionId });
      return Number(r.rows[0].id);
    });
    return { id: iid };
  });

  app.delete('/admin/product-images/:id', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const id = pid(req);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query('DELETE FROM product_images WHERE id = $1 RETURNING product_id', [id]);
      if (!r.rowCount) throw new HttpError(404, 'rasm topilmadi');
      await audit(c, { action: 'product_image.remove', objectType: 'product', objectId: String(r.rows[0].product_id), oldValue: { imageId: id }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}
