// Iste'molchi katalogi (§14–§18). Ko'rinish qoidalari services.customerCatalog da — bu yerda faqat boyitish.
// Narx faqat do'kon paroli bilan (route'da tekshiriladi). Chegirma: firma darajasida, do'kon ko'rsatilgan bo'lsa shu do'kon uchun.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import type { Pool } from './db.js';
import { checkStorePassword } from './passwords.js';
import { HttpError } from './errors.js';
import { customerCatalog } from './services.js';
import { DEFAULT_MARKUP_PERCENT, consumerBasePrice, finalConsumerPrice } from './pricing.js';

const money = (n: number) => Math.round(n * 100) / 100;

export interface CatalogVariant {
  id: number;
  sku: string | null;
  attributes: Record<string, string>;
  qty: number;
  inStock: boolean;
  price: number | null;
  oldPrice: number | null;
}

export interface CatalogProduct {
  id: number;
  name: string;
  description: string | null;
  unit: string;
  categoryId: number | null;
  discountPercent: number;
  images: string[];
  hasPrice: boolean;
  fromPrice: number | null;
  oldFromPrice: number | null;
  variants: CatalogVariant[];
}

// Kategoriya ichki daraxti: berilgan id va uning barcha avlodlari (3 darajagacha)
export function subtreeIds(categories: { id: number; parent_id: number | null }[], rootId: number): Set<number> {
  const out = new Set<number>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of categories) {
      if (c.parent_id !== null && out.has(Number(c.parent_id)) && !out.has(Number(c.id))) {
        out.add(Number(c.id));
        grew = true;
      }
    }
  }
  return out;
}

export async function customerCatalogRich(
  pool: Pool,
  storeId: number,
  opts: { q?: string; categoryId?: number } = {},
): Promise<CatalogProduct[]> {
  const base = await customerCatalog(pool, storeId);
  if (!base.length) return [];
  const ids = base.map((p) => p.id);

  const meta = await pool.query(
    `SELECT p.id, p.unit, p.category_id FROM products p WHERE p.id = ANY($1::bigint[])`,
    [ids],
  );
  const metaById = new Map(meta.rows.map((r) => [Number(r.id), r]));

  const st = await pool.query(
    'SELECT s.company_id, co.inventory_enabled FROM stores s JOIN companies co ON co.id = s.company_id WHERE s.id = $1',
    [storeId],
  );
  const companyId = Number(st.rows[0].company_id);
  const invOn = Boolean(st.rows[0].inventory_enabled);

  const variants = await pool.query(
    `SELECT pv.id, pv.product_id, pv.sku, pv.attributes, coalesce(i.qty, 0)::int AS qty, coalesce(i.available, true) AS available,
            (SELECT pr.amount FROM prices pr
              WHERE pr.variant_id = pv.id AND pr.company_id = $3 AND pr.price_type = 'base' AND pr.valid_to IS NULL
              ORDER BY pr.valid_from DESC LIMIT 1) AS base_price,
            (SELECT co.markup_percent FROM companies co WHERE co.id = $3) AS markup_percent,
            (SELECT spo.amount FROM store_price_overrides spo WHERE spo.store_id = $1 AND spo.variant_id = pv.id) AS override_price
       FROM product_variants pv
       LEFT JOIN inventory i ON i.variant_id = pv.id AND i.store_id = $1
      WHERE pv.product_id = ANY($2::bigint[])
      ORDER BY pv.id`,
    [storeId, ids, companyId],
  );

  const discounts = await pool.query(
    `SELECT product_id, max(percent) AS percent FROM discounts
      WHERE company_id = $1 AND (store_id IS NULL OR store_id = $2)
        AND product_id = ANY($3::bigint[])
        AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())
      GROUP BY product_id`,
    [companyId, storeId, ids],
  );
  const pctOf = new Map(discounts.rows.map((r) => [Number(r.product_id), Number(r.percent)]));

  const images = await pool.query(
    `SELECT product_id, url FROM product_images WHERE product_id = ANY($1::bigint[]) ORDER BY sort_order, id`,
    [ids],
  );
  const imgsOf = new Map<number, string[]>();
  for (const r of images.rows) {
    const k = Number(r.product_id);
    imgsOf.set(k, [...(imgsOf.get(k) ?? []), r.url as string]);
  }

  const byProduct = new Map<number, CatalogVariant[]>();
  for (const v of variants.rows) {
    const pid = Number(v.product_id);
    const pct = pctOf.get(pid) ?? 0;
    const basePrice = v.base_price === null ? null : Number(v.base_price);
    const markup = Number(v.markup_percent ?? DEFAULT_MARKUP_PERCENT);
    const override = v.override_price === null || v.override_price === undefined ? null : Number(v.override_price);
    const consumerBase = basePrice === null ? null : consumerBasePrice(basePrice, markup);
    const finalPrice = override !== null
      ? money(override)
      : basePrice === null ? null : finalConsumerPrice({ base: basePrice, markupPercent: markup, discountPercent: pct, override: null });
    const row: CatalogVariant = {
      id: Number(v.id),
      sku: v.sku,
      attributes: v.attributes ?? {},
      qty: Number(v.qty),
      inStock: invOn ? Number(v.qty) > 0 : Boolean(v.available),
      price: finalPrice,
      oldPrice: override === null && pct > 0 && consumerBase !== null ? consumerBase : null,
    };
    byProduct.set(pid, [...(byProduct.get(pid) ?? []), row]);
  }

  let products: CatalogProduct[] = base.map((p) => {
    const m = metaById.get(p.id);
    const vs = byProduct.get(p.id) ?? [];
    const priced = vs.filter((v) => v.price !== null);
    const cheapest = priced.reduce<CatalogVariant | null>((a, v) => (a === null || (v.price as number) < (a.price as number) ? v : a), null);
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      unit: m?.unit ?? 'dona',
      categoryId: m?.category_id === null || m?.category_id === undefined ? null : Number(m.category_id),
      discountPercent: pctOf.get(p.id) ?? 0,
      images: imgsOf.get(p.id) ?? [],
      hasPrice: priced.length > 0,
      fromPrice: cheapest ? cheapest.price : null,
      oldFromPrice: cheapest ? cheapest.oldPrice : null,
      variants: vs,
    };
  });

  // Do'kon nomi (store_product_names): firma katalogidagi nomni do'kon o'zgartirgan bo'lsa, shu ko'rinadi
  const names = await pool.query('SELECT product_id, name FROM store_product_names WHERE store_id = $1', [storeId]);
  const nameOf = new Map(names.rows.map((r) => [Number(r.product_id), String(r.name)]));
  if (nameOf.size) products = products.map((p) => (nameOf.has(p.id) ? { ...p, name: nameOf.get(p.id) as string } : p));

  if (opts.categoryId !== undefined) {
    const cats = await pool.query('SELECT id, parent_id FROM categories');
    const allowed = subtreeIds(cats.rows.map((c) => ({ id: Number(c.id), parent_id: c.parent_id === null ? null : Number(c.parent_id) })), opts.categoryId);
    products = products.filter((p) => p.categoryId !== null && allowed.has(p.categoryId));
  }
  if (opts.q) {
    const needle = opts.q.toLowerCase();
    products = products.filter((p) => p.name.toLowerCase().includes(needle));
  }
  return products;
}

export function registerCatalogRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest) => authenticate(pool, req);

  // Viloyatdagi faol do'konlar (§14): mijoz do'kon tanlaydi, parolni keyin kiritadi
  app.get('/regions/:id/stores', async (req) => {
    await who(req);
    const regionId = Number((req.params as { id: string }).id);
    const r = await pool.query(
      `SELECT s.id, s.name, s.lat, s.lng, s.min_order_amount
         FROM stores s JOIN companies co ON co.id = s.company_id
        WHERE s.region_id = $1 AND s.status = 'active' AND co.status = 'active'
        ORDER BY s.id`,
      [regionId],
    );
    return { stores: r.rows };
  });

  // Viloyatlar ro'yxati: mijoz o'z viloyatini tanlaydi
  app.get('/regions', async (req) => {
    await who(req);
    const r = await pool.query('SELECT id, name FROM regions ORDER BY name');
    return { regions: r.rows };
  });

  // Mijozning viloyati saqlanadi (keyingi kirishlarda ham). Mavjud viloyat bo'lishi shart.
  app.put('/me/region', async (req) => {
    const auth = await who(req);
    const body = z.object({ regionId: z.number().int().positive() }).parse(req.body);
    const r = await pool.query('UPDATE users SET region_id = $2, updated_at = now() WHERE id = $1 RETURNING id', [auth.userId, body.regionId]);
    if (!r.rowCount) throw new HttpError(404, 'foydalanuvchi topilmadi');
    return { ok: true };
  });

  // Kategoriyalar (§16): faqat faol, tartib bo'yicha; klient daraxtni yig'adi
  app.get('/categories', async (req) => {
    const auth = await who(req);
    if (!auth.isSuperAdmin) {
      // Xodim (istalgan rolga ega) kategoriyalarni ko'radi; mijoz faqat customer.category.view bo'lsa
      const staff = await pool.query('SELECT 1 FROM user_roles WHERE user_id = $1 LIMIT 1', [auth.userId]);
      if (!staff.rowCount && !(await customerHas(pool, 'customer.category.view'))) throw new HttpError(403, 'kategoriyalar mijozlar uchun yopiq');
    }
    const r = await pool.query(
      `SELECT id, parent_id, name, color, icon_url, image_url, sort_order
         FROM categories WHERE is_active ORDER BY parent_id NULLS FIRST, sort_order, id`,
    );
    return { categories: r.rows };
  });
}

export const catalogBodySchema = z.object({
  password: z.string().min(1).max(100),
  q: z.string().trim().max(100).optional(),
  categoryId: z.number().int().positive().optional(),
});

// Do'kon katalogi: paroldan keyin boyitilgan ro'yxat. Parol noto'g'ri bo'lsa 401/429 (passwords.ts).
// Iste'molchi ruxsati: customer roli (role_permissions) bo'yicha. Super Admin checkbox'lar orqali boshqaradi.
export async function customerHas(pool: Pool, permission: string): Promise<boolean> {
  const r = await pool.query(
    `SELECT 1 FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
      WHERE r.code = 'customer' AND p.code = $1 LIMIT 1`,
    [permission],
  );
  return (r.rowCount ?? 0) > 0;
}

export async function storeCatalogResponse(pool: Pool, storeId: number, body: z.infer<typeof catalogBodySchema>, ip: string | null) {
  await checkStorePassword(pool, storeId, 'public_customer', body.password, ip);
  if (!(await customerHas(pool, 'customer.catalog.view'))) throw new HttpError(403, 'mahsulotlarni ko\'rish mijozlar uchun yopiq');
  if (body.q && !(await customerHas(pool, 'customer.search'))) throw new HttpError(403, 'qidiruv mijozlar uchun yopiq');
  if (body.categoryId !== undefined && !(await customerHas(pool, 'customer.category.view'))) throw new HttpError(403, 'kategoriyalar mijozlar uchun yopiq');
  let products = await customerCatalogRich(pool, storeId, { q: body.q, categoryId: body.categoryId });
  if (!(await customerHas(pool, 'customer.price.view'))) {
    products = products.map((p) => ({
      ...p, hasPrice: false, fromPrice: null, oldFromPrice: null, discountPercent: 0,
      variants: p.variants.map((v) => ({ ...v, price: null, oldPrice: null })),
    }));
  }
  if (!(await customerHas(pool, 'customer.category.view'))) products = products.map((p) => ({ ...p, categoryId: null }));
  return { products };
}
