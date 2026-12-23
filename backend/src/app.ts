// HTTP yuzasi. Har route: autentifikatsiya → validatsiya → ruxsat → tranzaksiya → audit.
import Fastify, { type FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import { authenticate, loginWithTelegram } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { checkStorePassword, setStorePassword } from './passwords.js';
import { can, requireCan, requireSaMfa, requireSuperAdmin, type Auth } from './policy.js';
import * as svc from './services.js';
import { registerSaAuthRoutes } from './sa-auth.js';
import { createLimiter, type Limiter } from './rate-limit.js';
import { registerAdminCabinetRoutes } from './admin-cabinet.js';
import { registerCrmAdminRoutes } from './crm-admin.js';
import { registerCompanyCabinetRoutes, registerCompanyCategoryRoute, registerCompanyImageRoutes } from './company-cabinet.js';
import { registerInventoryRoutes } from './inventory.js';
import { registerCartRoutes } from './cart.js';
import { registerPaymentRoutes } from './payments.js';
import { registerDeliveryRoutes } from './delivery.js';
import { registerMapRoutes } from './map.js';
import { registerBroadcastRoutes } from './broadcast.js';
import { registerStoreCabinetRoutes } from './store-cabinet.js';
import { registerStaffCabinetRoutes } from './staff-cabinet.js';
import { registerCatalogRoutes, catalogBodySchema, storeCatalogResponse } from './catalog.js';
import { registerAdminCatalogRoutes } from './admin-catalog.js';
import { registerRoleRoutes } from './role-routes.js';
import { registerPricingRoutes } from './pricing.js';
import { registerSaDirectoryRoutes } from './sa-directory.js';
import { registerImageRequestRoutes } from './image-requests.js';
import { flushNotices, type Fetch } from './notify.js';
import { registerStoreIssueRoutes } from './store-issue.js';
import { registerCompanyProductRoutes } from './company-products.js';
import { registerReportRoutes } from './reports-routes.js';
import { assertRoutePolicies } from './route-guard.js';

export interface Deps {
  pool: Pool;
  botToken: string;
  sessionTtlHours: number;
  initDataMaxAgeSec: number;
  corsOrigins?: string[];
  trustProxy?: boolean;   // Caddy orqasida: real IP uchun X-Forwarded-For ishonchli bo'lsin
  notifications?: 'on' | 'off';   // 'on': har o'zgarishdan keyin Telegram navbati fonda yuboriladi
  notifyFetch?: Fetch;             // test uchun; bo'lmasa global fetch
}

export function buildApp(deps: Deps) {
  const { pool } = deps;
  const app = Fastify({ logger: false, trustProxy: deps.trustProxy ?? false });
  // Har route ro'yxati (METHOD /path). Oxirida ruxsat deklaratsiyasi tekshiriladi (route-guard.ts).
  const routeKeys: string[] = [];
  app.addHook('onRoute', (r) => {
    if (r.method !== 'HEAD') routeKeys.push(`${r.method} ${r.url}`);
  });
  app.decorate('routeKeys', routeKeys);
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);

  // Mini App boshqa originda ishlaydi. Faqat ro'yxatdagi origin; credentials va cookie yo'q (token sarlavhada).
  const allowed = new Set(deps.corsOrigins ?? []);
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    if (origin && allowed.has(origin)) {
      reply.header('access-control-allow-origin', origin);
      reply.header('vary', 'origin');
      reply.header('access-control-allow-headers', 'authorization,content-type');
      reply.header('access-control-allow-methods', 'GET,POST,PUT,DELETE,OPTIONS');
      reply.header('access-control-max-age', '600');
    }
    if (req.method === 'OPTIONS') return reply.code(204).send();
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message, ...(err.details !== undefined ? { details: err.details } : {}) });
    if (err instanceof ZodError) return reply.code(400).send({ error: 'noto\'g\'ri so\'rov', details: err.issues });
    const e = err as { code?: string; message: string };
    if (e.code === '23505') return reply.code(409).send({ error: 'allaqachon mavjud' });
    if (e.code === '23503') return reply.code(404).send({ error: 'bog\'liq yozuv topilmadi' });
    if (e.code === '23514') return reply.code(409).send({ error: 'qoida buzildi' });
    if (e.code === 'P0001') return reply.code(403).send({ error: e.message });
    console.error(err);
    return reply.code(500).send({ error: 'ichki xato' });
  });

  // Brute-force/flood himoyasi: IP bo'yicha (§4). Limitlar keng: NAT orqasidagi ko'p foydalanuvchi uchun.
  const limTelegram = createLimiter({ windowMs: 60_000, max: 120 });
  const limSa = createLimiter({ windowMs: 60_000, max: 30 });
  const guard = (lim: Limiter, req: { ip: string }) => {
    const r = lim.hit(req.ip);
    if (!r.ok) throw new HttpError(429, `juda ko'p so'rov, ${r.retryAfterSec} soniyadan keyin urinib ko'ring`);
  };

  app.post('/auth/telegram', async (req) => {
    guard(limTelegram, req);
    const body = z.object({ initData: z.string().min(1).max(4096) }).parse(req.body);
    const r = await loginWithTelegram(pool, body.initData, deps.botToken, deps.initDataMaxAgeSec, deps.sessionTtlHours);
    return { token: r.token };
  });

  app.get('/me', async (req) => {
    const auth = await who(req);
    return { userId: auth.userId, isSuperAdmin: auth.isSuperAdmin };
  });


  app.post('/admin/companies/:id/approve', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const id = idOf((req.params as { id: string }).id);
    await withActor(pool, auth.userId, (c) => svc.approveCompany(c, id, auth.sessionId));
    return { ok: true };
  });


  app.post('/admin/stores/:id/approve', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const id = idOf((req.params as { id: string }).id);
    await withActor(pool, auth.userId, (c) => svc.approveStore(c, id, auth.sessionId));
    return { ok: true };
  });

  app.post('/admin/companies/:id/subscription', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const id = idOf((req.params as { id: string }).id);
    const body = z.object({
      planCode: z.string().min(1).max(30),
      days: z.number().int().min(1).max(400),
      amount: z.number().min(0),
      paymentRef: z.string().min(1).max(100),
    }).parse(req.body);
    return withActor(pool, auth.userId, (c) => svc.activateSubscription(c, id, body, auth.sessionId));
  });

  app.post('/admin/companies/:id/regions', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const id = idOf((req.params as { id: string }).id);
    const body = z.object({ regionId: z.number().int().positive(), allowed: z.boolean() }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      await c.query(
        `INSERT INTO company_regions (company_id, region_id, is_allowed, set_by)
         VALUES ($1, $2, $3, current_actor_id())
         ON CONFLICT (company_id, region_id) DO UPDATE SET is_allowed = EXCLUDED.is_allowed, set_by = EXCLUDED.set_by, updated_at = now()`,
        [id, body.regionId, body.allowed],
      );
      await audit(c, { action: 'company.region', objectType: 'company', objectId: String(id), newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Katalog mahsuloti: yaratiladi yashirin (§41.3), faqat Super Admin faollashtiradi
  app.post('/admin/products', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const body = z.object({
      name: z.string().min(2).max(160),
      description: z.string().max(2000).optional(),
      categoryId: z.number().int().positive().optional(),
    }).parse(req.body);
    const r = await withActor(pool, auth.userId, async (c) => {
      const ins = await c.query(
        `INSERT INTO products (name, description, category_id) VALUES ($1, $2, $3) RETURNING id`,
        [body.name, body.description ?? null, body.categoryId ?? null],
      );
      const id = Number(ins.rows[0].id);
      await audit(c, { action: 'product.create', objectType: 'product', objectId: String(id), newValue: body, success: true, sessionId: auth.sessionId });
      return id;
    });
    return { id: r };
  });

  app.post('/admin/products/:id/activate', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const id = idOf((req.params as { id: string }).id);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(`UPDATE products SET status = 'active' WHERE id = $1 AND status = 'hidden' RETURNING id`, [id]);
      if (!r.rowCount) throw new HttpError(409, 'mahsulot topilmadi yoki allaqachon faol');
      await audit(c, { action: 'product.activate', objectType: 'product', objectId: String(id), success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Mahsulotni firmaga Super Admin biriktiradi (tasdiq)
  app.post('/admin/company-products', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const body = z.object({ companyId: z.number().int().positive(), productId: z.number().int().positive() }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      await c.query(
        `INSERT INTO company_products (company_id, product_id, approved_by_super_admin, approved_by, approved_at)
         VALUES ($1, $2, true, current_actor_id(), now())
         ON CONFLICT (company_id, product_id) DO UPDATE
           SET approved_by_super_admin = true, approved_by = EXCLUDED.approved_by, approved_at = now()`,
        [body.companyId, body.productId],
      );
      await audit(c, { action: 'company_product.approve', objectType: 'product', objectId: String(body.productId), newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Firma o'z mahsulot ko'rinishini boshqaradi — faqat SA tasdiqlagan mahsulot bilan
  app.post('/companies/:id/products/:productId/visibility', async (req) => {
    const auth = await who(req);
    const companyId = idOf((req.params as { id: string }).id);
    const productId = idOf((req.params as { productId: string }).productId);
    await requireCan(pool, auth, 'product.visibility.manage', { companyId });
    const body = z.object({ visible: z.boolean() }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `UPDATE company_products SET is_visible = $3
          WHERE company_id = $1 AND product_id = $2 AND approved_by_super_admin RETURNING product_id`,
        [companyId, productId, body.visible],
      );
      if (!r.rowCount) throw new HttpError(403, 'mahsulot Super Admin tomonidan tasdiqlanmagan');
      await audit(c, { action: 'company_product.visibility', objectType: 'product', objectId: String(productId), newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.post('/admin/super-admin-blocks', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const body = z.object({
      targetType: z.enum(['company', 'product', 'category', 'store', 'region', 'district', 'service', 'store_product']),
      targetId: z.number().int().positive(),
      companyId: z.number().int().positive().optional(),
      storeId: z.number().int().positive().optional(),
      reason: z.string().max(500).optional(),
    }).parse(req.body);
    const r = await withActor(pool, auth.userId, async (c) => {
      const ins = await c.query(
        `INSERT INTO super_admin_blocks (target_type, target_id, company_id, store_id, reason, created_by)
         VALUES ($1, $2, $3, $4, $5, current_actor_id()) RETURNING id`,
        [body.targetType, body.targetId, body.companyId ?? null, body.storeId ?? null, body.reason ?? null],
      );
      await audit(c, { action: 'block.add', objectType: body.targetType, objectId: String(body.targetId), newValue: body, success: true, sessionId: auth.sessionId });
      return ins.rows[0];
    });
    return { id: Number(r.id) };
  });

  app.delete('/admin/super-admin-blocks/:id', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const id = idOf((req.params as { id: string }).id);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query('UPDATE super_admin_blocks SET released_at = now() WHERE id = $1 AND released_at IS NULL RETURNING id', [id]);
      if (!r.rowCount) throw new HttpError(404, 'taqiq topilmadi');
      await audit(c, { action: 'block.release', objectType: 'block', objectId: String(id), success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Do'kon parolini o'rnatish: maxfiy — egasi, ochiq — faqat SA (trigger ham tekshiradi)
  app.put('/stores/:id/passwords/:kind', async (req) => {
    const auth = await who(req);
    const storeId = idOf((req.params as { id: string }).id);
    const kind = z.enum(['private_cabinet', 'public_customer']).parse((req.params as { kind: string }).kind);
    const st = await pool.query('SELECT company_id FROM stores WHERE id = $1', [storeId]);
    if (!st.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
    const companyId = Number(st.rows[0].company_id);
    if (kind === 'public_customer') requireSuperAdmin(auth);
    else await requireCan(pool, auth, 'store_password.manage', { companyId, storeId });
    const body = z.object({ password: z.string().min(8).max(100) }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      await setStorePassword(c, storeId, kind, body.password, auth.userId);
      await audit(c, { action: 'store_password.set', objectType: 'store', objectId: String(storeId), newValue: { kind }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.post('/companies/:id/staff', async (req) => {
    const auth = await who(req);
    const companyId = idOf((req.params as { id: string }).id);
    const body = z.object({
      telegramId: z.number().int().positive(),
      roleCode: z.enum(['manager', 'assistant']),
      storeId: z.number().int().positive().optional(),
    }).parse(req.body);
    await requireCan(pool, auth, 'staff.manage', { companyId, storeId: body.storeId });
    return withActor(pool, auth.userId, (c) => svc.addStaff(c, companyId, body, auth.sessionId));
  });

  // Mijoz: do'kon ochiq paroli bilan katalogni ko'radi (§13.2)
  app.post('/stores/:id/catalog', async (req) => {
    const auth = await who(req);
    const storeId = idOf((req.params as { id: string }).id);
    const body = catalogBodySchema.parse(req.body);
    return { ...(await storeCatalogResponse(pool, storeId, body, req.ip ?? null)), viewer: auth.userId };
  });

  app.get('/admin/audit/verify', async (req) => {
    const auth = await who(req);
    requireSuperAdmin(auth);
    const r = await pool.query('SELECT verify_audit_chain()::bigint AS bad');
    return { brokenRows: Number(r.rows[0].bad) };
  });

  // 4-bosqich: Super Admin mustaqil kirishi va kabineti
  // Sog'liqlik: balansir/monitoring uchun. DB ga ulanish tekshiriladi; ichki xato tafsilotlari chiqmaydi.
  app.get('/healthz', async (_req, reply) => {
    try {
      await pool.query('SELECT 1');
      return { ok: true };
    } catch {
      reply.code(503);
      return { ok: false };
    }
  });

  registerSaAuthRoutes(app, pool, (req) => guard(limSa, req));
  registerAdminCabinetRoutes(app, pool);
  registerCrmAdminRoutes(app, pool);
  registerCompanyCabinetRoutes(app, pool);
  registerCompanyCategoryRoute(app, pool);
  registerCompanyImageRoutes(app, pool);
  registerInventoryRoutes(app, pool);
  registerCartRoutes(app, pool);
  registerPaymentRoutes(app, pool);
  registerDeliveryRoutes(app, pool);
  registerMapRoutes(app, pool);
  registerBroadcastRoutes(app, pool);
  registerStoreCabinetRoutes(app, pool);
  registerPricingRoutes(app, pool);
  registerSaDirectoryRoutes(app, pool);
  registerImageRequestRoutes(app, pool);
  registerStoreIssueRoutes(app, pool);
  registerCompanyProductRoutes(app, pool);

  // Telegram navbatini yuborish. Yozuv marshrutlaridan keyin fonda (javobni kutmaydi).
  let flushing = false;
  if (deps.notifications === 'on') {
    const fetchImpl: Fetch = deps.notifyFetch ?? ((url, init) => fetch(url, init));
    app.addHook('onResponse', async (req) => {
      if (req.method === 'GET' || flushing) return;
      flushing = true;
      flushNotices(pool, deps.botToken, fetchImpl).catch(() => undefined).finally(() => { flushing = false; });
    });
  }
  // Super Admin: navbatni qo'lda yuborish (qayta urinish). Parol matni navbatda bo'lmaydi.
  app.post('/admin/notifications/flush', async (req) => {
    const auth = await authenticate(pool, req);
    requireSaMfa(auth);
    const fetchImpl: Fetch = deps.notifyFetch ?? ((url, init) => fetch(url, init));
    return flushNotices(pool, deps.botToken, fetchImpl);
  });
  registerStaffCabinetRoutes(app, pool);
  registerCatalogRoutes(app, pool);
  registerAdminCatalogRoutes(app, pool);
  registerRoleRoutes(app, pool);
  registerReportRoutes(app, pool);

  void can;
  assertRoutePolicies(routeKeys);
  return app;
}
