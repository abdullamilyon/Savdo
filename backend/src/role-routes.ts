import { queueNotice, queueToSuperAdmins } from './notify.js';
// 13-bosqich HTTP route lari. Har route policy-map.ts da deklaratsiyalangan (route-guard tekshiradi).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { withActor, type Pool } from './db.js';
import { idOf } from './errors.js';
import { requireCan, requireSaMfa, type Auth } from './policy.js';
import * as sa from './store-approval.js';
import * as roles from './role-catalog.js';
import { effectivePermissions, pickCabinet } from './me-permissions.js';

export function registerRoleRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);
  const pid = (req: FastifyRequest, name = 'id'): number => idOf((req.params as Record<string, string>)[name]);

  // Kirgan foydalanuvchi: ruxsatlari va kabineti (menyu shundan yasaladi)
  app.get('/me/permissions', async (req) => {
    const auth = await who(req);
    const p = await effectivePermissions(pool, auth);
    return { ...p, cabinet: pickCabinet(p) };
  });

  // Firma kabineti: kutilayotgan do'konlar va assortiment so'rovlari
  app.get('/companies/:id/store-approvals', async (req) => {
    const auth = await who(req);
    const companyId = pid(req);
    await requireCan(pool, auth, 'store.approve', { companyId });
    return withActor(pool, auth.userId, (c) => sa.listCompanyApprovals(c, companyId));
  });

  // Firma egasi do'konni tasdiqlaydi va do'kon egasini belgilaydi
  app.post('/companies/:id/stores/:storeId/approve', async (req) => {
    const auth = await who(req);
    const companyId = pid(req);
    const storeId = pid(req, 'storeId');
    await requireCan(pool, auth, 'store.approve', { companyId });
    const body = z.object({ storeOwnerTelegramId: z.number().int().positive() }).parse(req.body);
    return withActor(pool, auth.userId, async (c) => {
      const r = await sa.approveStoreByCompany(c, companyId, storeId, { telegramId: body.storeOwnerTelegramId }, auth.sessionId);
      await queueNotice(c, r.storeOwnerUserId, `Do'koningiz tasdiqlandi (do'kon #${storeId}). Ikki parolingiz (iste'molchi va kabinet) Super Admin tomonidan beriladi. Parollar Telegram'ga yuborilmaydi.`, `store-approved-owner:${storeId}`);
      await queueToSuperAdmins(c, `Do'kon #${storeId} tasdiqlandi (firma #${companyId}). Ikki parolni yaratib do'kon egasiga berish kerak (Admin: do'konlar, parol berish).`, `store-approved-sa:${storeId}`);
      return r;
    });
  });

  // Do'kon egasi parolni bir marta ko'radi. Javob no-store, log yozilmaydi.
  app.post('/stores/:id/password/reveal', async (req, reply) => {
    const auth = await who(req);
    const storeId = pid(req);
    const password = await withActor(pool, auth.userId, async (c) => {
      const p = await sa.revealStorePassword(c, auth.userId, storeId, auth.sessionId);
      await queueToSuperAdmins(c, `Do'kon #${storeId} paroli egasi tomonidan ko'rsatildi.`, `store-revealed-sa:${storeId}:${Date.now()}`);
      return p;
    });
    reply.header('cache-control', 'no-store');
    return { password };
  });

  app.post('/stores/:id/assortment-requests', async (req) => {
    const auth = await who(req);
    const storeId = pid(req);
    await requireCan(pool, auth, 'store.assortment.request', { storeId });
    const body = z.object({ productId: z.number().int().positive() }).parse(req.body);
    return withActor(pool, auth.userId, (c) =>
      sa.requestStoreProduct(c, storeId, body.productId, auth.userId, auth.sessionId));
  });

  app.post('/companies/:id/assortment-requests/:rid/decision', async (req) => {
    const auth = await who(req);
    const companyId = pid(req);
    const rid = pid(req, 'rid');
    await requireCan(pool, auth, 'store.assortment.decide', { companyId });
    const body = z.object({ accept: z.boolean() }).parse(req.body);
    return withActor(pool, auth.userId, (c) =>
      sa.decideStoreProduct(c, companyId, rid, body.accept, auth.sessionId));
  });

  // ---- Rol katalogi (Super Admin, mustaqil 2FA)
  // Barcha ruxsatlar ro'yxati (hatto hech bir rolga berilmagan yangi ruxsatlar ham) — sa-roles checkbox'lari uchun
  app.get('/admin/permissions', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const r = await pool.query('SELECT code FROM permissions ORDER BY code');
    return { permissions: r.rows.map((x: { code: string }) => x.code) };
  });

  app.get('/admin/roles', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    return withActor(pool, auth.userId, (c) => roles.listRoles(c));
  });

  app.post('/admin/roles', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const body = z.object({
      code: z.string(),
      nameUz: z.string().min(2).max(60),
      nameRu: z.string().min(2).max(60),
      permissions: z.array(z.string()).max(200),
    }).parse(req.body);
    return withActor(pool, auth.userId, (c) => roles.createCustomRole(c, body, auth.sessionId));
  });

  app.put('/admin/roles/:code/permissions', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const code = String((req.params as { code: string }).code);
    const body = z.object({ permissions: z.array(z.string()).max(200), reason: z.string() }).parse(req.body);
    return withActor(pool, auth.userId, (c) =>
      roles.setRolePermissions(c, code, body.permissions, body.reason, auth.sessionId));
  });

  app.delete('/admin/roles/:code', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const code = String((req.params as { code: string }).code);
    await withActor(pool, auth.userId, (c) => roles.deleteCustomRole(c, code, auth.sessionId));
    return { ok: true };
  });
}
