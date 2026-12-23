// Super Admin: firma va do'konlarni yaratish, tahrirlash, o'chirish (spec §2).
// Firma va do'kon faqat Super Admin tomonidan yaratiladi (mustaqil 2FA sessiya bilan).
// Mas'ul shaxs — botda ro'yxatdan o'tgan faol foydalanuvchi (telegram id orqali).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { requireCan, requireSuperAdmin, type Auth } from './policy.js';
import { createCompany, createStore } from './services.js';
import { queueNotice } from './notify.js';

const phone = z.string().regex(/^\+?[0-9 ()-]{7,20}$/, 'telefon raqami noto\'g\'ri');
const text = (max: number) => z.string().trim().min(1).max(max);
const idParam = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

const companyBody = z.object({
  name: z.string().trim().min(2).max(120),
  regionId: z.number().int().positive().nullable().optional(),
  ownerTelegramId: z.number().int().positive().optional(), // super admin uchun majburiy; firma yaratuvchi uchun o'zi
  phone: phone.optional(),
  address: text(300).optional(),
  extraInfo: text(1000).optional(),
  active: z.boolean().optional(), // yo'q bo'lsa — pending (tasdiqlash oqimi), true — faol, false — nofaol
});

const storeBody = z.object({
  name: z.string().trim().min(2).max(120),
  regionId: z.number().int().positive(),
  phone: phone.optional(),
  address: text(300).optional(),
  extraInfo: text(1000).optional(),
  active: z.boolean().optional(),
});

export function registerSaDirectoryRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);

  app.post('/companies', async (req) => {
    const auth = await who(req);
    if (!auth.isSuperAdmin) await requireCan(pool, auth, 'company.create', {});
    const raw = companyBody.parse(req.body);
    if (auth.isSuperAdmin && raw.ownerTelegramId === undefined) throw new HttpError(400, 'mas\'ul shaxs Telegram ID kerak');
    // Oddiy yaratuvchi: egasi — o'zi, holat — pending (super admin tasdiqlaydi)
    const body = auth.isSuperAdmin ? raw : { ...raw, active: undefined };
    return withActor(pool, auth.userId, async (c) => {
      let ownerTg = body.ownerTelegramId as number;
      if (!auth.isSuperAdmin) {
        const me = await c.query('SELECT telegram_id FROM users WHERE id = $1', [auth.userId]);
        ownerTg = Number(me.rows[0].telegram_id);
      }
      const owner = await c.query('SELECT id, status FROM users WHERE telegram_id = $1', [ownerTg]);
      if (!owner.rowCount) throw new HttpError(404, 'mas\'ul shaxs botda ro\'yxatdan o\'tmagan');
      if (owner.rows[0].status !== 'active') throw new HttpError(403, 'mas\'ul shaxs akkaunti faol emas');
      const created = await createCompany(c, Number(owner.rows[0].id), body.name, body.regionId ?? null, auth.sessionId);
      await c.query(
        `UPDATE companies SET phone = $2, address = $3, extra_info = $4,
                status = CASE WHEN $5::boolean IS NULL THEN status WHEN $5::boolean THEN 'active' ELSE 'blocked' END,
                approved_by = CASE WHEN $5::boolean THEN current_actor_id() ELSE approved_by END,
                approved_at = CASE WHEN $5::boolean THEN now() ELSE approved_at END
          WHERE id = $1`,
        [created.id, body.phone ?? null, body.address ?? null, body.extraInfo ?? null, body.active ?? null],
      );
      await audit(c, { action: 'company.create', objectType: 'company', objectId: String(created.id), newValue: { name: body.name, active: body.active ?? null }, success: true, sessionId: auth.sessionId });
      await queueNotice(c, Number(owner.rows[0].id), `Firmangiz yaratildi: «${body.name}» (#${created.id}). Holat: ${body.active === false ? 'nofaol' : body.active === true ? 'faol' : 'tasdiqlash kutilmoqda'}.`, `company-created:${created.id}`);
      const st = await c.query('SELECT status FROM companies WHERE id = $1', [created.id]);
      return { id: created.id, status: st.rows[0].status };
    });
  });

  app.put('/admin/companies/:id', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const id = idParam(req);
    const body = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      regionId: z.number().int().positive().nullable().optional(),
      phone: phone.nullable().optional(),
      address: text(300).nullable().optional(),
      extraInfo: text(1000).nullable().optional(),
      ownerTelegramId: z.number().int().positive().optional(),
      active: z.boolean().optional(),
    }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query(
        `SELECT name, region_id, phone, address, extra_info, owner_id, status FROM companies WHERE id = $1 AND status <> 'deleted' FOR UPDATE`, [id],
      );
      if (!old.rowCount) throw new HttpError(404, 'firma topilmadi');
      let ownerId: number | null = null;
      if (body.ownerTelegramId !== undefined) {
        const u = await c.query('SELECT id, status FROM users WHERE telegram_id = $1', [body.ownerTelegramId]);
        if (!u.rowCount) throw new HttpError(404, 'mas\'ul shaxs botda ro\'yxatdan o\'tmagan');
        if (u.rows[0].status !== 'active') throw new HttpError(403, 'mas\'ul shaxs akkaunti faol emas');
        ownerId = Number(u.rows[0].id);
        await c.query(
          `INSERT INTO user_roles (user_id, role_id, scope_type, scope_id, granted_by)
           SELECT $1, r.id, 'company', $2, current_actor_id() FROM roles r WHERE r.code = 'company_owner'
             AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = $1 AND ur.role_id = r.id AND ur.scope_type = 'company' AND ur.scope_id = $2)`,
          [ownerId, id],
        );
      }
      await c.query(
        `UPDATE companies SET
           name = coalesce($2, name),
           region_id = CASE WHEN $3::boolean THEN $4 ELSE region_id END,
           phone = CASE WHEN $5::boolean THEN $6 ELSE phone END,
           address = CASE WHEN $7::boolean THEN $8 ELSE address END,
           extra_info = CASE WHEN $9::boolean THEN $10 ELSE extra_info END,
           owner_id = coalesce($11, owner_id),
           status = CASE WHEN $12::boolean THEN CASE WHEN $13::boolean THEN 'active' ELSE 'blocked' END ELSE status END
         WHERE id = $1`,
        [
          id, body.name ?? null,
          body.regionId !== undefined, body.regionId ?? null,
          body.phone !== undefined, body.phone ?? null,
          body.address !== undefined, body.address ?? null,
          body.extraInfo !== undefined, body.extraInfo ?? null,
          ownerId,
          body.active !== undefined, body.active ?? false,
        ],
      );
      await audit(c, { action: 'company.edit', objectType: 'company', objectId: String(id), oldValue: old.rows[0], newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // O'chirish — yumshoq (status = deleted). Ma'lumot va tarix saqlanadi.
  app.delete('/admin/companies/:id', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const id = idParam(req);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query(`SELECT status FROM companies WHERE id = $1 AND status <> 'deleted' FOR UPDATE`, [id]);
      if (!old.rowCount) throw new HttpError(404, 'firma topilmadi');
      await c.query(`UPDATE companies SET status = 'deleted' WHERE id = $1`, [id]);
      await audit(c, { action: 'company.delete', objectType: 'company', objectId: String(id), oldValue: old.rows[0], success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.post('/companies/:id/stores', async (req) => {
    const auth = await who(req);
    const id = idParam(req);
    if (!auth.isSuperAdmin) await requireCan(pool, auth, 'store.create', { companyId: id });
    const raw = storeBody.parse(req.body);
    const body = auth.isSuperAdmin ? raw : { ...raw, active: undefined };   // firma yaratgan do'kon: pending
    return withActor(pool, auth.userId, async (c) => {
      const co = await c.query(`SELECT id FROM companies WHERE id = $1 AND status <> 'deleted'`, [id]);
      if (!co.rowCount) throw new HttpError(404, 'firma topilmadi');
      const created = await createStore(c, id, body.name, body.regionId, auth.sessionId);
      await c.query(
        `UPDATE stores SET phone = $2, address = $3, extra_info = $4,
                status = CASE WHEN $5::boolean IS NULL THEN status WHEN $5::boolean THEN 'active' ELSE 'blocked' END
          WHERE id = $1`,
        [created.id, body.phone ?? null, body.address ?? null, body.extraInfo ?? null, body.active ?? null],
      );
      const st = await c.query('SELECT status FROM stores WHERE id = $1', [created.id]);
      return { id: created.id, status: st.rows[0].status };
    });
  });

  app.put('/admin/stores/:id', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const id = idParam(req);
    const body = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      regionId: z.number().int().positive().optional(),
      phone: phone.nullable().optional(),
      address: text(300).nullable().optional(),
      extraInfo: text(1000).nullable().optional(),
      active: z.boolean().optional(),
    }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query(`SELECT name, region_id, phone, address, extra_info, status FROM stores WHERE id = $1 AND status <> 'deleted' FOR UPDATE`, [id]);
      if (!old.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
      await c.query(
        `UPDATE stores SET
           name = coalesce($2, name),
           region_id = coalesce($3, region_id),
           phone = CASE WHEN $4::boolean THEN $5 ELSE phone END,
           address = CASE WHEN $6::boolean THEN $7 ELSE address END,
           extra_info = CASE WHEN $8::boolean THEN $9 ELSE extra_info END,
           status = CASE WHEN $10::boolean THEN CASE WHEN $11::boolean THEN 'active' ELSE 'blocked' END ELSE status END
         WHERE id = $1`,
        [
          id, body.name ?? null, body.regionId ?? null,
          body.phone !== undefined, body.phone ?? null,
          body.address !== undefined, body.address ?? null,
          body.extraInfo !== undefined, body.extraInfo ?? null,
          body.active !== undefined, body.active ?? false,
        ],
      );
      await audit(c, { action: 'store.edit', objectType: 'store', objectId: String(id), oldValue: old.rows[0], newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.delete('/admin/stores/:id', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const id = idParam(req);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query(`SELECT status FROM stores WHERE id = $1 AND status <> 'deleted' FOR UPDATE`, [id]);
      if (!old.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
      await c.query(`UPDATE stores SET status = 'deleted' WHERE id = $1`, [id]);
      await audit(c, { action: 'store.delete', objectType: 'store', objectId: String(id), oldValue: old.rows[0], success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}
