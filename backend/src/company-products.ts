// Firma o'z mahsulotini yaratadi va o'chiradi (product.create / product.delete checkbox'lari).
// Yaratilgan mahsulot super admin tasdiqlagunicha ko'rinmaydi (company_products.approved_by_super_admin = false).
// Tasdiqlangan mahsulotni firma o'chira olmaydi: faqat super admin.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { requireCan, type Auth } from './policy.js';
import { queueToSuperAdmins } from './notify.js';

export function registerCompanyProductRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);
  const idp = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

  app.post('/companies/:id/products', async (req) => {
    const auth = await who(req);
    const companyId = idp(req);
    await requireCan(pool, auth, 'product.create', { companyId });
    const body = z.object({
      name: z.string().trim().min(2).max(120),
      categoryId: z.number().int().positive(),
      sku: z.string().trim().min(1).max(64).optional(),
      description: z.string().trim().max(1000).optional(),
    }).parse(req.body);
    return withActor(pool, auth.userId, async (c) => {
      const co = await c.query(`SELECT status FROM companies WHERE id = $1`, [companyId]);
      if (!co.rowCount || co.rows[0].status !== 'active') throw new HttpError(409, 'firma faol emas');
      const cat = await c.query('SELECT 1 FROM categories WHERE id = $1 AND is_active', [body.categoryId]);
      if (!cat.rowCount) throw new HttpError(400, 'kategoriya topilmadi yoki faol emas');
      const p = await c.query(
        `INSERT INTO products (owner_company_id, category_id, name, description) VALUES ($1, $2, $3, $4) RETURNING id`,
        [companyId, body.categoryId, body.name, body.description ?? null],
      );
      const productId = Number(p.rows[0].id);
      const v = await c.query('INSERT INTO product_variants (product_id, sku) VALUES ($1, $2) RETURNING id', [productId, body.sku ?? null]);
      // Super admin yaratsa darhol tasdiqlanadi; firma yaratsa — kutiladi
      const approved = auth.isSuperAdmin;
      await c.query(
        `INSERT INTO company_products (company_id, product_id, approved_by_super_admin, approved_by, approved_at, is_visible)
         VALUES ($1, $2, $3, CASE WHEN $3 THEN current_actor_id() ELSE NULL END, CASE WHEN $3 THEN now() ELSE NULL END, true)`,
        [companyId, productId, approved],
      );
      await audit(c, { action: 'company_product.create', objectType: 'product', objectId: String(productId), newValue: { companyId, approved }, success: true, sessionId: auth.sessionId });
      if (!approved) await queueToSuperAdmins(c, `Firma #${companyId} yangi mahsulot yaratdi: «${body.name}» (#${productId}). Tasdiqlash kutilmoqda.`, `product-pending:${productId}`);
      return { productId, variantId: Number(v.rows[0].id), approved };
    });
  });

  app.delete('/companies/:id/products/:pid', async (req) => {
    const auth = await who(req);
    const companyId = idp(req);
    const productId = idp(req, 'pid');
    await requireCan(pool, auth, 'product.delete', { companyId });
    await withActor(pool, auth.userId, async (c) => {
      const cp = await c.query(
        `SELECT cp.approved_by_super_admin FROM company_products cp JOIN products p ON p.id = cp.product_id
          WHERE cp.company_id = $1 AND cp.product_id = $2 AND p.owner_company_id = $1 FOR UPDATE OF cp`,
        [companyId, productId],
      );
      if (!cp.rowCount) throw new HttpError(404, 'mahsulot topilmadi (faqat firma o\'zi yaratgan mahsulot)');
      if (cp.rows[0].approved_by_super_admin && !auth.isSuperAdmin) {
        throw new HttpError(409, 'tasdiqlangan mahsulotni faqat super admin o\'chiradi');
      }
      await c.query('UPDATE company_products SET is_visible = false WHERE company_id = $1 AND product_id = $2', [companyId, productId]);
      await c.query(`UPDATE products SET status = 'deleted' WHERE id = $1`, [productId]);
      await audit(c, { action: 'company_product.delete', objectType: 'product', objectId: String(productId), newValue: { companyId }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}
