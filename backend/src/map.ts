// Lokatsiya va xarita (§27). Firma va do'kon lokatsiyasi, aloqa ma'lumotlari; Super Admin filtrlangan ro'yxat/xarita.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { requireAdminPerm } from './admin-cabinet.js';
import { requireCan } from './policy.js';

const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);
const coord = { lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) };
const round6 = (n: number) => Number(n.toFixed(6));

export function registerMapRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest) => authenticate(pool, req);

  app.put('/companies/:id/location', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'company.manage', { companyId: id });
    const body = z.object({ ...coord, phone: z.string().trim().max(32).nullable().optional(), address: z.string().trim().max(300).nullable().optional() }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `UPDATE companies SET lat = $2, lng = $3,
                phone = CASE WHEN $4::boolean THEN $5::text ELSE phone END,
                address = CASE WHEN $6::boolean THEN $7::text ELSE address END
          WHERE id = $1 AND status <> 'deleted' RETURNING id`,
        [id, round6(body.lat), round6(body.lng), body.phone !== undefined, body.phone ?? null, body.address !== undefined, body.address ?? null],
      );
      if (!r.rowCount) throw new HttpError(404, 'firma topilmadi');
      await audit(c, { action: 'company.location', objectType: 'company', objectId: String(id), newValue: { lat: body.lat, lng: body.lng }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Do'kon aloqa va turi (lokatsiya /stores/:id/location da)
  app.put('/stores/:id/contact', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'store.manage', { storeId: id });
    const body = z.object({
      phone: z.string().trim().max(32).nullable().optional(),
      address: z.string().trim().max(300).nullable().optional(),
      storeType: z.enum(['oziq_ovqat', 'kiyim', 'qurilish', 'boshqa']).optional(),
    }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `UPDATE stores SET
            phone = CASE WHEN $2::boolean THEN $3::text ELSE phone END,
            address = CASE WHEN $4::boolean THEN $5::text ELSE address END,
            store_type = coalesce($6, store_type)
          WHERE id = $1 AND status <> 'deleted' RETURNING id`,
        [id, body.phone !== undefined, body.phone ?? null, body.address !== undefined, body.address ?? null, body.storeType ?? null],
      );
      if (!r.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
      await audit(c, { action: 'store.contact', objectType: 'store', objectId: String(id), newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Super Admin xaritasi: barcha firma va do'konlar, filtrlar bilan. Ro'yxat ko'rinishi uchun ham shu ma'lumot.
  app.get('/admin/map', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'companies.view');
    const q = z.object({
      kind: z.enum(['company', 'store']).optional(),
      region: z.coerce.number().int().positive().optional(),
      district: z.coerce.number().int().positive().optional(),
      company: z.coerce.number().int().positive().optional(),
      store: z.coerce.number().int().positive().optional(),
      status: z.enum(['active', 'blocked', 'pending', 'rejected']).optional(),
      storeType: z.enum(['oziq_ovqat', 'kiyim', 'qurilish', 'boshqa']).optional(),
      q: z.string().trim().max(100).optional(),
    }).parse(req.query);
    const like = q.q ? `%${q.q}%` : null;

    const companies = q.kind === 'store' || q.store || q.storeType || q.district ? [] : (await pool.query(
      `SELECT c.id, c.name, c.status, c.region_id, c.phone, c.address, c.lat, c.lng
         FROM companies c
        WHERE c.status <> 'deleted'
          AND ($1::bigint IS NULL OR c.region_id = $1)
          AND ($2::bigint IS NULL OR c.id = $2)
          AND ($3::text IS NULL OR c.status = $3)
          AND ($4::text IS NULL OR c.name ILIKE $4)
        ORDER BY c.id LIMIT 500`,
      [q.region ?? null, q.company ?? null, q.status ?? null, like],
    )).rows.map((r) => ({ kind: 'company', ...r, hasLocation: r.lat !== null }));

    const stores = q.kind === 'company' ? [] : (await pool.query(
      `SELECT s.id, s.name, s.status, s.company_id, s.region_id, s.phone, s.address, s.lat, s.lng, s.store_type,
              coalesce(array_agg(sd.district_id) FILTER (WHERE sd.district_id IS NOT NULL), '{}') AS district_ids
         FROM stores s
         LEFT JOIN store_districts sd ON sd.store_id = s.id
        WHERE s.status <> 'deleted'
          AND ($1::bigint IS NULL OR s.region_id = $1)
          AND ($2::bigint IS NULL OR s.company_id = $2)
          AND ($3::bigint IS NULL OR s.id = $3)
          AND ($4::text IS NULL OR s.status = $4)
          AND ($5::text IS NULL OR s.store_type = $5)
          AND ($6::text IS NULL OR s.name ILIKE $6)
        GROUP BY s.id
        HAVING ($7::bigint IS NULL OR coalesce(bool_or(sd.district_id = $7), false))
        ORDER BY s.id LIMIT 500`,
      [q.region ?? null, q.company ?? null, q.store ?? null, q.status ?? null, q.storeType ?? null, like, q.district ?? null],
    )).rows.map((r) => ({ kind: 'store', ...r, hasLocation: r.lat !== null }));

    return { items: [...companies, ...stores] };
  });
}
